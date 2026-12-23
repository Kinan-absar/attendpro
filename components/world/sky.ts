// The colour of the sky, the sun and the ink for any hour of the day.
type RGB = [number, number, number];
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;

interface Key { h: number; top: RGB; mid: RGB; low: RGB; sun: RGB; power: number; ambient: number; night: number }
const K = (h: number, top: string, mid: string, low: string, sun: string, power: number, ambient: number, night: number): Key =>
  ({ h, top: hex(top), mid: hex(mid), low: hex(low), sun: hex(sun), power, ambient, night });

const KEYS: Key[] = [
  K(0, '#050B1C', '#0C1A38', '#1B3158', '#7F9BD8', 0.7, 0.55, 1),
  K(4.6, '#0E1840', '#3B3A74', '#B8677A', '#8FA3E0', 0.6, 0.6, 0.9),
  K(5.7, '#40549A', '#E78F86', '#FFD0A6', '#FFA06B', 2.6, 1.0, 0.25),
  K(7.2, '#6FB1E4', '#F6CBA8', '#FFE9CF', '#FFC48A', 3.2, 1.3, 0),
  K(10.5, '#4FA9E2', '#A9DAF0', '#EAF6F3', '#FFF1DA', 3.5, 1.5, 0),
  K(14, '#3F9BDB', '#97D1EF', '#F2F3E4', '#FFF4DE', 3.5, 1.5, 0),
  K(17.3, '#5E7FC6', '#FFB27C', '#FFD79A', '#FF9A52', 3.3, 1.15, 0.05),
  K(18.8, '#2B2C66', '#C4526C', '#FF9A62', '#FF6F4A', 2.0, 0.85, 0.55),
  K(20.4, '#0A1331', '#26285C', '#5B3A6E', '#8C9BE0', 0.8, 0.65, 1),
  K(24, '#050B1C', '#0C1A38', '#1B3158', '#7F9BD8', 0.7, 0.55, 1),
];

const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as RGB;
export const css = (c: RGB) => `rgb(${c.map(Math.round).join(' ')})`;
const lum = (c: RGB) => {
  const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export function skyAt(hour: number) {
  const h = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && KEYS[i + 1].h < h) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = Math.min(1, Math.max(0, (h - a.h) / (b.h - a.h)));
  const top = mix(a.top, b.top, t), mid = mix(a.mid, b.mid, t), low = mix(a.low, b.low, t);
  const n = (x: number, y: number) => x + (y - x) * t;
  return {
    top, mid, low, sun: mix(a.sun, b.sun, t),
    power: n(a.power, b.power), ambient: n(a.ambient, b.ambient), night: n(a.night, b.night),
    gradient: `linear-gradient(180deg, ${css(top)} 0%, ${css(mid)} 58%, ${css(low)} 100%)`,
    /** true when dark text reads better at the top / bottom of the sky */
    darkTop: lum(top) > 0.26,
    darkLow: lum(low) > 0.3,
  };
}

export const clock = (hour: number) => {
  const m = Math.floor((((hour % 24) + 24) % 24) * 60 + 0.001);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
