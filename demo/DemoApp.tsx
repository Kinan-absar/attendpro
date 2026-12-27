import React, { useEffect, useRef, useState } from 'react';
import App from '../App';
import { useLanguage } from '../utils/LanguageContext';
import { installDemo, type DemoRole } from './install';

const arabic = () => { try { return localStorage.getItem('app_lang') === 'ar'; } catch { return false; } };
const firstRole: DemoRole = new URLSearchParams(window.location.search).get('demo') === 'staff' ? 'staff' : 'owner';
// Before the app draws anything, so it never meets the real services
const demo = installDemo(arabic(), firstRole);

/** The real app with sample data, and a bar on top that says so. */
const DemoApp: React.FC = () => {
  const { isRtl } = useLanguage();
  const L = (en: string, ar: string) => (isRtl ? ar : en);
  const [role, setRole] = useState<DemoRole>(firstRole);
  const startedRtl = useRef(isRtl);
  // The sample names and places are written in one language, so a change starts the demo again in the other
  useEffect(() => { if (isRtl !== startedRtl.current) window.location.reload(); }, [isRtl]);
  const look = (next: DemoRole) => { if (next === role) return; setRole(next); demo.viewAs(next); window.scrollTo(0, 0); };
  return (
    <>
      <aside dir={isRtl ? 'rtl' : 'ltr'} aria-label={L('Demo', 'النسخة التجريبية')} className="bg-[#ff6b4a] text-[#0d213b] print:hidden" style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
        <div className="max-w-[86rem] mx-auto px-4 md:px-8 py-3 flex flex-wrap items-center gap-x-5 gap-y-2.5 text-start">
          <p className="flex-1 min-w-[14rem] text-base font-semibold">{L('This is a demo company. Try anything, nothing is saved.', 'هذه شركة تجريبية. جرّب ما تشاء، فلا شيء يُحفظ.')}</p>
          <div role="group" aria-label={L('Look around as', 'تصفّح بصفتك')} className="flex rounded-full bg-[#0d213b] p-1">
            {([['owner', L('Owner', 'المالك')], ['staff', L('Employee', 'موظف')]] as [DemoRole, string][]).map(([r, label]) => (
              <button key={r} type="button" aria-pressed={role === r} onClick={() => look(r)} className={`min-h-[2.5rem] px-5 rounded-full font-semibold ${role === r ? 'bg-white text-[#0d213b]' : 'text-white'}`}>{label}</button>
            ))}
          </div>
          <a href="/#/get-started" className="min-h-[3rem] px-5 rounded-full bg-white font-semibold inline-flex items-center">{L('Start free', 'ابدأ مجاناً')}</a>
        </div>
      </aside>
      <App key={role} />
    </>
  );
};

export default DemoApp;
