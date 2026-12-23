import React, { useEffect, useRef } from 'react';
import type { Worksite } from './worksite';

/** Loads the 3D site only when it is needed. Without WebGL the sky and the page still work. */
export const WorksiteCanvas: React.FC<{ onReady: (w: Worksite) => void; className?: string }> = ({ onReady, className = '' }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const cb = useRef(onReady);
  cb.current = onReady;
  useEffect(() => {
    let site: Worksite | null = null, gone = false;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    import('./worksite')
      .then(({ createWorksite }) => {
        if (gone || !ref.current) return;
        site = createWorksite(ref.current, { still });
        cb.current(site);
        ref.current.style.opacity = '1';
      })
      .catch((err) => console.warn('3D view unavailable', err));
    return () => { gone = true; site?.dispose(); };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className={className} style={{ opacity: 0, transition: 'opacity .7s ease-out' }} />;
};
