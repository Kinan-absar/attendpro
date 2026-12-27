import React, { useEffect, useRef } from 'react';
import { WorksiteCanvas } from './WorksiteCanvas';
import type { Shot, Worksite } from './worksite';
import { css, skyAt } from './sky';
import { useLanguage } from '../../utils/LanguageContext';
import './day.css';

/** The worksite at the real time of day, with a clock behind it. Used on the login and home screens. */
export const SitePanel: React.FC<{
  digits: string;
  hour: number;
  people: number | null;
  zone?: number;
  pulseKey?: string | number;
  wide: Shot;
  tall: Shot;
  className?: string;
  children: React.ReactNode;
}> = ({ digits, hour, people, zone = 0.5, pulseKey, wide, tall, className = '', children }) => {
  const site = useRef<Worksite | null>(null);
  const s = skyAt(hour);
  const { isRtl } = useLanguage();
  const apply = () => site.current?.set({ hour, people, zone, floors: 13, routeOn: 0, shot: window.innerWidth <= 760 ? tall : { ...wide, ox: isRtl ? -wide.ox : wide.ox } });
  const applyRef = useRef(apply);
  applyRef.current = apply;
  useEffect(apply);
  useEffect(() => { window.addEventListener('resize', apply); return () => window.removeEventListener('resize', apply); });
  const firstPulse = useRef(true);
  useEffect(() => { if (firstPulse.current) { firstPulse.current = false; return; } site.current?.pulse(); }, [pulseKey]);
  return (
    <div
      className={`day site-card ${className}`}
      style={{ '--ink': s.darkLow ? '#0d213b' : '#ffffff', '--ink-top': s.darkTop ? '#0d213b' : '#ffffff', '--low': css(s.low) } as React.CSSProperties}
    >
      <div className="sky" style={{ background: s.gradient }} />
      <div className="stars" style={{ opacity: Math.max(0, s.night - 0.5) * 1.6 }} />
      <div className="digits" aria-hidden="true">{digits}</div>
      <WorksiteCanvas later onReady={(w) => { site.current = w; applyRef.current(); }} />
      {children}
    </div>
  );
};
