import { imageUrl, listMaterials, type Material } from "@/lib/parts-db";
import { getTable } from "@/lib/local-db";

/**
 * البحث المرئي بدون إنترنت.
 * يقارن بصمة الصورة المرفوعة (average hash) بصور الأصناف المحفوظة محلياً،
 * ويدعم أيضاً البحث النصي داخل النسخة المحلية (الاسم/رقم المادة/الرقم المصنعي/الوصف).
 */

export type OfflineResult = {
  id: number;
  name: string;
  material_number: string;
  manufacturer_number: string | null;
  description: string | null;
  location: string | null;
  quantity: number;
  images: string[];
  score: number;
  matchedFields: string[];
  reason: string;
};

const HASH_SIZE = 16;

async function hashFromSrc(src: string): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = HASH_SIZE;
        canvas.height = HASH_SIZE;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0, HASH_SIZE, HASH_SIZE);
        const { data } = ctx.getImageData(0, 0, HASH_SIZE, HASH_SIZE);
        const gray = new Float32Array(HASH_SIZE * HASH_SIZE);
        let sum = 0;
        for (let i = 0; i < gray.length; i++) {
          const g = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
          gray[i] = g;
          sum += g;
        }
        const mean = sum / gray.length;
        const bits = new Uint8Array(gray.length);
        for (let i = 0; i < gray.length; i++) bits[i] = gray[i]! >= mean ? 1 : 0;
        resolve(bits);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function similarity(a: Uint8Array, b: Uint8Array): number {
  let same = 0;
  for (let i = 0; i < a.length; i++) if (a[i] === b[i]) same++;
  return same / a.length;
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, " ")
    .trim();
}

async function loadMaterials(): Promise<Material[]> {
  try {
    return await listMaterials();
  } catch {
    return ((await getTable<Material>("materials")) ?? []) as Material[];
  }
}

function toResult(m: Material, score: number, matchedFields: string[], reason: string): OfflineResult {
  return {
    id: m.id,
    name: m.name,
    material_number: m.material_number,
    manufacturer_number: m.manufacturer_number,
    description: m.description,
    location: m.location,
    quantity: m.quantity,
    images: m.images ?? [],
    score,
    matchedFields,
    reason,
  };
}

const HASH_CACHE_KEY = "vs-hash-cache-v1";
function loadHashCache(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(HASH_CACHE_KEY) || "{}"); } catch { return {}; }
}
function saveHashCache(c: Record<string, string>) {
  try { localStorage.setItem(HASH_CACHE_KEY, JSON.stringify(c)); } catch { /* quota */ }
}
const bitsToStr = (b: Uint8Array) => Array.from(b).join("");
const strToBits = (s: string) => Uint8Array.from(s, (ch) => (ch === "1" ? 1 : 0));

/**
 * فرز أولي سريع لكل صور الأصناف (بصمة بصرية) — يُستخدم لترشيح أقرب الأصناف
 * قبل المقارنة الدقيقة بالذكاء الاصطناعي، حتى لا يُستبعد أي صنف مصوَّر.
 * البصمات تُحفظ على الجهاز فتصبح عمليات البحث التالية فورية.
 */
export async function hashCandidates(dataUrl: string, limit = 40): Promise<{ id: number; sim: number }[]> {
  const target = await hashFromSrc(dataUrl);
  if (!target) return [];
  const materials = (await loadMaterials()).filter((m) => (m.images?.length ?? 0) > 0);
  const cache = loadHashCache();
  const jobs: { id: number; key: string }[] = [];
  for (const m of materials) for (const key of (m.images ?? []).slice(0, 3)) jobs.push({ id: m.id, key });
  const best = new Map<number, number>();
  let i = 0;
  const worker = async () => {
    while (i < jobs.length) {
      const j = jobs[i++]!;
      let bits: Uint8Array | null = cache[j.key] ? strToBits(cache[j.key]!) : null;
      if (!bits) {
        bits = await hashFromSrc(imageUrl(j.key));
        if (bits) cache[j.key] = bitsToStr(bits);
      }
      if (!bits) continue;
      // also compare against the inverted hash so a black part matches a white photo
      const s = similarity(target, bits);
      const inv = 1 - s;
      const v = Math.max(s, inv * 0.9);
      if (v > (best.get(j.id) ?? 0)) best.set(j.id, v);
    }
  };
  await Promise.all(Array.from({ length: 16 }, worker));
  saveHashCache(cache);
  return Array.from(best.entries())
    .map(([id, sim]) => ({ id, sim }))
    .sort((a, b) => b.sim - a.sim)
    .slice(0, limit);
}

/** مطابقة الصورة بالصور المحفوظة محلياً (تعمل بدون إنترنت عبر ذاكرة التطبيق). */
export async function offlineImageSearch(dataUrl: string, limit = 5): Promise<OfflineResult[]> {
  const target = await hashFromSrc(dataUrl);
  const materials = await loadMaterials();
  if (!target) return [];
  const scored: OfflineResult[] = [];
  const candidates = materials.filter((m) => (m.images?.length ?? 0) > 0).slice(0, 1200);
  for (const m of candidates) {
    let best = 0;
    for (const key of (m.images ?? []).slice(0, 2)) {
      const h = await hashFromSrc(imageUrl(key));
      if (h) best = Math.max(best, similarity(target, h));
    }
    if (best > 0.6) scored.push(toResult(m, best, ["image"], "تشابه شكل الصورة مع صورة الصنف المحفوظة"));
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

/** بحث نصي داخل النسخة المحلية: الاسم، رقم المادة، الرقم المصنعي، الوصف. */
export async function offlineTextSearch(query: string, limit = 8): Promise<OfflineResult[]> {
  const q = normalize(query);
  if (!q) return [];
  const tokens = q.split(" ").filter(Boolean);
  const materials = await loadMaterials();
  const out: OfflineResult[] = [];
  for (const m of materials) {
    const fields: Array<[string, string, number]> = [
      ["material_number", normalize(m.material_number ?? ""), 1],
      ["manufacturer_number", normalize(m.manufacturer_number ?? ""), 0.95],
      ["name", normalize(m.name ?? ""), 0.9],
      ["description", normalize(m.description ?? ""), 0.7],
    ];
    let score = 0;
    const matched: string[] = [];
    for (const [field, value, weight] of fields) {
      if (!value) continue;
      if (value === q) { score = Math.max(score, weight); matched.push(field); continue; }
      if (value.includes(q)) { score = Math.max(score, weight * 0.9); matched.push(field); continue; }
      const hits = tokens.filter((t) => value.includes(t)).length;
      if (hits) { score = Math.max(score, weight * (0.5 + 0.4 * (hits / tokens.length))); matched.push(field); }
    }
    if (score > 0) out.push(toResult(m, score, Array.from(new Set(matched)), "تطابق نصي من البيانات المحفوظة على الجهاز"));
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}
