import React, { useEffect, useRef } from 'react';
import type { Worksite } from './worksite';

/** Loads the 3D site only when it is needed. Without WebGL the sky and the page still work. */
export const WorksiteCanvas: React.FC<{ onReady: (w: Worksite) => void; className?: string; /** Lets the page open first. Drawing the site can hold up a slow phone. */ later?: boolean }> = ({ onReady, className = '', later = false }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  const cb = useRef(onReady);
  cb.current = onReady;
  useEffect(() => {
    let site: Worksite | null = null, gone = false, timer = 0;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const pause = later ? new Promise((go) => { timer = window.setTimeout(go, 1500); }) : Promise.resolve();
    pause
      .then(() => import('./worksite'))
      .then(({ createWorksite }) => {
        if (gone || !ref.current) return;
        site = createWorksite(ref.current, { still });
        cb.current(site);
        ref.current.style.opacity = '1';
      })
      .catch((err) => console.warn('3D view unavailable', err));
    return () => { gone = true; window.clearTimeout(timer); site?.dispose(); };
  }, []);
  return <canvas ref={ref} aria-hidden="true" className={className} style={{ opacity: 0, transition: 'opacity .7s ease-out' }} />;
};
