/** Finds the written answer that fits a typed question. No AI and no network: it runs on the person's own device. */
export type HelpFor = 'staff' | 'admin' | 'web';
export interface HelpText { q: string; a: string[]; words: string }
export interface HelpEntry { id: string; for: HelpFor[]; en: HelpText; ar: HelpText; go?: string }

const EN_STOP = new Set('a an the i my me we our you your it its is are am was be been do does did done to of in on at for from with and or if so can could should would will how what where when why which who whom there this that these those please want need help tell about get got have has had im ive id no teamflow any some just use'.split(' '));
const AR_STOP = new Set('في من على عن الى مع هل ما ماذا كيف اين متى لماذا ليش وين شلون كيفيه هذا هذه ذلك التي الذي ان او ثم قد لم لن هو هي انا نحن اريد ابغي ابغى ابي عايز بدي ممكن يمكن يمكنني استطيع اقدر لو سمحت من فضلك تيم فلو'.split(' ').map(normalise));

export function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640'’]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** "I can't", "it does not", "لا أستطيع": what matters is that something is refused. */
const NOT = new Set(['cant', 'cannot', 'not', 'dont', 'doesnt', 'wont', 'didnt', 'isnt', 'unable', 'لا']);

function stem(w: string): string {
  if (/[\u0600-\u06ff]/.test(w)) {
    let s = w;
    if (s.length > 4) s = s.replace(/^(وال|بال|كال|فال|لل|ال)/, '');
    if (s.length > 4) s = s.replace(/(اتي|تي|ات|ين|ون|ها|هم|ه|ي)$/, '');
    return s;
  }
  let s = w;
  if (s.length > 4) s = s.replace(/(ings|ing|ies|ied|ed|es|s)$/, (m) => (m === 'ies' || m === 'ied' ? 'y' : ''));
  else if (s.length === 4) s = s.replace(/([^s])s$/, '$1');
  return s.replace(/([a-z])\1$/, '$1').replace(/e$/, '');
}

export function tokens(text: string): string[] {
  const out: string[] = [];
  for (const w of normalise(text).split(' ')) {
    if (NOT.has(w)) { out.push('!not'); continue; }
    if (!w || EN_STOP.has(w) || AR_STOP.has(w)) continue;
    const s = stem(w);
    if (s.length > 1 || /\d/.test(s)) out.push(s);
  }
  return Array.from(new Set(out));
}

/** Neighbouring words, small ones included, so "what is rota" differs from "make a rota". */
function pairs(text: string): string[] {
  const w = normalise(text).split(' ').filter(Boolean);
  return w.slice(1).map((x, i) => `${w[i]} ${x}`);
}

/** 1 = same word, less for a small typo or a shared beginning, 0 = different. */
function closeness(a: string, b: string): number {
  if (a === b) return 1;
  const short = Math.min(a.length, b.length);
  if (short >= 4 && (a.startsWith(b) || b.startsWith(a))) return 0.8;
  if (short < 4 || Math.abs(a.length - b.length) > 1) return 0;
  // One letter changed, missing, extra, or two swapped
  let i = 0;
  while (i < short && a[i] === b[i]) i++;
  const restA = a.slice(i), restB = b.slice(i);
  const one =
    restA.slice(1) === restB.slice(1) || restA.slice(1) === restB || restA === restB.slice(1) ||
    (restA[0] === restB[1] && restA[1] === restB[0] && restA.slice(2) === restB.slice(2));
  return one ? 0.7 : 0;
}

interface Row { entry: HelpEntry; title: Set<string>; all: Set<string>; pairs: Set<string>; titles: string[] }
export type HelpIndex = { rows: Row[]; weight: Map<string, number> };

/** Both languages are searched, so an Arabic question works on an English screen and the other way round. */
export function buildIndex(entries: HelpEntry[]): HelpIndex {
  const rows = entries.map((entry) => {
    const title = new Set([...tokens(entry.en.q), ...tokens(entry.ar.q)]);
    const texts = [entry.en.q, entry.en.words, entry.ar.q, entry.ar.words];
    return {
      entry, title,
      all: new Set([...title, ...tokens(entry.en.words), ...tokens(entry.ar.words)]),
      pairs: new Set(texts.flatMap(pairs)),
      titles: [normalise(entry.en.q), normalise(entry.ar.q)],
    };
  });
  const seen = new Map<string, number>();
  for (const r of rows) for (const w of r.all) seen.set(w, (seen.get(w) || 0) + 1);
  // A word found in few answers says more than one found everywhere
  const weight = new Map(Array.from(seen, ([w, n]) => [w, Math.log(1 + rows.length / n) * (w === '!not' ? 0.4 : 1)] as const));
  return { rows, weight };
}

export interface HelpResult { best: HelpEntry | null; others: HelpEntry[] }

export function findHelp(index: HelpIndex, question: string): HelpResult {
  const asked = tokens(question);
  const whole = normalise(question);
  const exact = whole ? index.rows.find((r) => r.titles.includes(whole)) : undefined;
  if (asked.length === 0) return { best: exact?.entry ?? null, others: [] };
  const askedPairs = pairs(question);
  const rare = Math.log(1 + index.rows.length);
  const known = new Map<string, number>();
  const scored = index.rows
    .map((r) => {
      let score = 0;
      for (const q of asked) {
        let top = 0;
        for (const w of r.all) {
          const c = closeness(q, w);
          if (!c) continue;
          const s = c * (index.weight.get(w) || 0) * (r.title.has(w) ? 1.35 : 1);
          if (s > top) top = s;
        }
        if (top > (known.get(q) || 0)) known.set(q, top);
        score += top;
      }
      const base = score;
      if (base > 0) score += askedPairs.filter((p) => r.pairs.has(p)).length * rare * 0.18;
      return { entry: r.entry, score, base };
    })
    .sort((a, b) => b.score - a.score);
  // How much of the question do we understand at all? Words we have never seen count against us.
  const possible = asked.reduce((n, q) => n + (known.get(q) || rare * 0.6), 0);
  const share = (x: { base: number }) => x.base / possible;
  const good = scored.filter((x) => x.base > 0 && share(x) >= 0.3);
  const best = good[0] && share(good[0]) >= 0.5 ? good[0] : null;
  const chosen = exact?.entry ?? best?.entry ?? null;
  return { best: chosen, others: good.filter((x) => x.entry !== chosen).slice(0, 3).map((x) => x.entry) };
}
