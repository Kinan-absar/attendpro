/**
 * Draws a QR code for a short web link, up to 106 characters. Nothing is sent to another service.
 * Byte mode, error correction level M, versions 1 to 6.
 */
// version: [error-correction bytes per block, blocks, data bytes per block]
const SIZES: [number, number, number][] = [[10, 1, 16], [16, 1, 28], [26, 1, 44], [18, 2, 32], [24, 2, 43], [16, 4, 27]];

const EXP: number[] = [];
const LOG: number[] = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a: number, b: number) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function errorBytes(data: number[], count: number): number[] {
  let gen = [1];
  for (let i = 0; i < count; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rest = [...data, ...new Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = rest[i]; if (f) gen.forEach((g, j) => { rest[i + j] ^= mul(g, f); }); }
  return rest.slice(data.length);
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (_r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Rows of dark (true) and light (false) squares, without the white margin. */
export function qrMatrix(text: string): boolean[][] {
  const bytes = Array.from(new TextEncoder().encode(text));
  const v = SIZES.findIndex(([, blocks, size]) => bytes.length + 2 <= blocks * size);
  if (v < 0) throw new Error('This link is too long for a QR code.');
  const [ec, blocks, size] = SIZES[v];
  const n = 21 + v * 4;

  const bits = `0100${bytes.length.toString(2).padStart(8, '0')}${bytes.map((b) => b.toString(2).padStart(8, '0')).join('')}0000`;
  const data = (bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2));
  for (let pad = 0xec; data.length < blocks * size; pad ^= 0xec ^ 0x11) data.push(pad);
  const parts = Array.from({ length: blocks }, (_, i) => data.slice(i * size, (i + 1) * size));
  const checks = parts.map((p) => errorBytes(p, ec));
  const stream = [
    ...Array.from({ length: size }, (_, i) => parts.map((p) => p[i])).flat(),
    ...Array.from({ length: ec }, (_, i) => checks.map((p) => p[i])).flat(),
  ].map((b) => b.toString(2).padStart(8, '0')).join('');

  const grid: (boolean | null)[][] = Array.from({ length: n }, () => new Array(n).fill(null));
  const finder = (r0: number, c0: number) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      if (r0 + r < 0 || r0 + r >= n || c0 + c < 0 || c0 + c >= n) continue;
      const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      grid[r0 + r][c0 + c] = ring === 3 || ring <= 1;
    }
  };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  if (v > 0) for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) grid[n - 7 + r][n - 7 + c] = Math.max(Math.abs(r), Math.abs(c)) !== 1;
  for (let i = 8; i < n - 8; i++) { grid[6][i] = i % 2 === 0; grid[i][6] = i % 2 === 0; }

  // Which mask was used, written twice. Level M is 00, so only the mask number remains.
  const format = (mask: number) => {
    let rem = mask << 10;
    for (let i = 14; i >= 10; i--) if (rem & (1 << i)) rem ^= 0x537 << (i - 10);
    return ((mask << 10) | rem) ^ 0x5412;
  };
  const writeFormat = (g: (boolean | null)[][], mask: number) => {
    const f = format(mask);
    for (let i = 0; i < 15; i++) {
      const on = ((f >> i) & 1) === 1;
      g[i < 6 ? i : i < 8 ? i + 1 : n - 15 + i][8] = on;
      g[8][i < 8 ? n - 1 - i : i === 8 ? 7 : 14 - i] = on;
    }
    g[n - 8][8] = true;
  };
  writeFormat(grid, 0); // reserves the squares; the real one is written below

  const free: [number, number][] = [];
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < n; i++) for (const c of [right, right - 1]) { const r = up ? n - 1 - i : i; if (grid[r][c] === null) free.push([r, c]); }
  }

  // Lower is easier for a camera: long single-colour runs and solid blocks cost points
  const cost = (g: boolean[][]) => {
    let total = 0;
    for (let a = 0; a < n; a++) for (const at of [(b: number) => g[a][b], (b: number) => g[b][a]]) {
      for (let b = 1, run = 1; b <= n; b++) { if (b < n && at(b) === at(b - 1)) run++; else { if (run >= 5) total += run - 2; run = 1; } }
    }
    for (let r = 1; r < n; r++) for (let c = 1; c < n; c++) if (g[r][c] === g[r - 1][c] && g[r][c] === g[r][c - 1] && g[r][c] === g[r - 1][c - 1]) total += 3;
    return total;
  };
  let best: boolean[][] | null = null;
  let bestCost = Infinity;
  MASKS.forEach((flip, mask) => {
    const g = grid.map((row) => row.map(Boolean));
    free.forEach(([r, c], i) => { g[r][c] = (stream[i] === '1') !== flip(r, c); });
    writeFormat(g, mask);
    const price = cost(g);
    if (price < bestCost) { best = g; bestCost = price; }
  });
  return best!;
}

/** One SVG path for the whole code, with the 4-square white margin that cameras need. */
export function qrPath(text: string): { path: string; size: number } {
  const m = qrMatrix(text);
  const path = m.flatMap((row, r) => row.map((on, c) => (on ? `M${c + 4} ${r + 4}h1v1h-1z` : ''))).join('');
  return { path, size: m.length + 8 };
}
