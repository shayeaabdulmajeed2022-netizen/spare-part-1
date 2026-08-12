/** Pure text-matching helpers for the visual (image) search feature. No side effects. */

/**
 * Common OCR confusions folded in BOTH directions (letter and digit map to the
 * same canonical glyph) so "GVP-I6", "GVP-16" and "GVP-l6" all compare equal.
 */
const OCR_MAP: Record<string, string> = {
  // O / 0 / Q
  "0": "o", "q": "o",
  // I / l / 1 / | / !
  "1": "i", "l": "i", "|": "i", "!": "i",
  // S / 5 / $
  "5": "s", "$": "s",
  // B / 8
  "8": "b",
  // Z / 2
  "2": "z",
  // G / 6
  "6": "g",
  // A / @ / 4
  "@": "a", "4": "a",
  // T / 7
  "7": "t",
  // C / (
  "(": "c",
};

const ARABIC_MAP: Record<string, string> = {
  "أ": "ا", "إ": "ا", "آ": "ا", "ٱ": "ا",
  "ة": "ه", "ى": "ي", "ئ": "ي", "ؤ": "و",
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
};

/** Lowercase, strip diacritics/punctuation, unify Arabic letters and digits. */
export function normalize(input: string): string {
  if (!input) return "";
  let s = input.toLowerCase();
  s = s.replace(/[\u064B-\u065F\u0670]/g, ""); // Arabic diacritics
  s = s.replace(/[أإآٱةىئؤ٠-٩]/g, (c) => ARABIC_MAP[c] ?? c);
  s = s.replace(/[^\p{L}\p{N}]+/gu, " ");
  return s.replace(/\s+/g, " ").trim();
}

/** Aggressive form that folds OCR-confusable characters together (o/0/q, i/l/1, s/5 ...). */
export function ocrFold(input: string): string {
  const s = normalize(input);
  return s.replace(/[0q1l|!5$8267@4(]/g, (c) => OCR_MAP[c] ?? c);
}


export function tokens(input: string): string[] {
  return normalize(input).split(" ").filter((t) => t.length > 0);
}

function bigrams(s: string): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}

/** Dice coefficient on character bigrams — robust for partial words. */
export function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return (2 * inter) / (A.size + B.size);
}

export interface MatchableItem {
  id: number;
  name: string;
  material_number: string;
  manufacturer_number?: string | null;
  description?: string | null;
}

export interface FieldHit {
  field: "name" | "material_number" | "manufacturer_number" | "description";
  score: number;
}

/**
 * Score an item against OCR text + extracted tokens.
 * Returns 0..1 where 1 means an exact hit on an identifying field.
 */
export function scoreItem(item: MatchableItem, queryText: string, queryTokens: string[]): { score: number; hits: FieldHit[] } {
  const q = normalize(queryText);
  const qf = ocrFold(queryText);
  const qTokens = Array.from(new Set([...queryTokens.map(normalize).filter(Boolean), ...tokens(queryText)]));

  const fields: { field: FieldHit["field"]; value: string; weight: number }[] = [
    { field: "material_number", value: item.material_number ?? "", weight: 1 },
    { field: "manufacturer_number", value: item.manufacturer_number ?? "", weight: 1 },
    { field: "name", value: item.name ?? "", weight: 0.95 },
    { field: "description", value: item.description ?? "", weight: 0.8 },
  ];

  const hits: FieldHit[] = [];
  let best = 0;

  for (const f of fields) {
    if (!f.value) continue;
    const v = normalize(f.value);
    const vf = ocrFold(f.value);
    let s = 0;

    // exact / containment
    if (q && (v === q || vf === qf)) s = 1;
    else if (q && q.length >= 3 && (v.includes(q) || vf.includes(qf))) s = 0.92;
    else if (v.length >= 3 && q.includes(v)) s = 0.88;

    // token coverage
    if (qTokens.length) {
      const vTokens = v.split(" ");
      let covered = 0;
      for (const t of qTokens) {
        if (!t) continue;
        const tf = ocrFold(t);
        const exact = vTokens.some((w) => w === t || ocrFold(w) === tf);
        if (exact) { covered += 1; continue; }
        const partial = vTokens.some((w) => (w.length >= 3 && (w.includes(t) || t.includes(w))) || similarity(ocrFold(w), tf) >= 0.8);
        if (partial) covered += 0.7;
      }
      s = Math.max(s, (covered / qTokens.length) * 0.9);
    }

    // fuzzy whole-string fallback
    s = Math.max(s, similarity(qf, vf) * 0.75);

    const weighted = s * f.weight;
    if (weighted > 0.05) hits.push({ field: f.field, score: weighted });
    if (weighted > best) best = weighted;
  }

  hits.sort((a, b) => b.score - a.score);
  return { score: Math.min(best, 1), hits: hits.slice(0, 3) };
}

export function rankItems<T extends MatchableItem>(
  items: T[],
  queryText: string,
  queryTokens: string[],
  limit = 15,
): { item: T; score: number; hits: FieldHit[] }[] {
  const scored = items.map((item) => {
    const { score, hits } = scoreItem(item, queryText, queryTokens);
    return { item, score, hits };
  });
  return scored
    .filter((s) => s.score >= 0.28)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
