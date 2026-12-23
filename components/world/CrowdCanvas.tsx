import React, { useEffect, useRef } from 'react';
import type { Crowd } from './crowd';

/** People gather on the ground as the team grows; the ring they fill is the plan. */
export const CrowdCanvas: React.FC<{ count: number; plan: number; caps: number[]; names: string[] }> = ({ count, plan, caps, names }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const tags = useRef<(HTMLElement | null)[]>([]);
  const crowd = useRef<Crowd | null>(null);
  const state = useRef({ count, plan });
  state.current = { count, plan };
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let gone = false;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // wait until the section is near, so the first screen stays light
    const near = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      near.disconnect();
      import('./crowd').then(({ createCrowd }) => {
        if (gone) return;
        crowd.current = createCrowd(el, caps, () => tags.current, still);
        crowd.current.set(state.current.count, state.current.plan);
      }).catch((err) => console.warn('3D view unavailable', err));
    }, { rootMargin: '600px' });
    near.observe(el);
    return () => { gone = true; near.disconnect(); crowd.current?.dispose(); crowd.current = null; };
  }, []);
  useEffect(() => { crowd.current?.set(count, plan); }, [count, plan]);
  return (
    <div className="crowd" aria-hidden="true">
      <canvas ref={canvas} />
      {names.map((n, i) => <span key={i} ref={(e) => { tags.current[i] = e; }} data-on={i === plan ? '1' : '0'} dir="auto">{n}</span>)}
    </div>
  );
};
