import { rankItems, type MatchableItem } from "@/lib/ocr-match";

const GATEWAY = "https://ai.gateway.lovable.dev/v1/chat/completions";
const VISION_MODEL = "google/gemini-3.6-flash";

export interface VisualCandidate extends MatchableItem {
  location: string | null;
  quantity: number;
  images: string[];
}

export interface ImageMatch {
  /** 0..1 similarity based on shape / geometry / details — color excluded. */
  score: number;
  reasons: string[];
}

export interface VisualSearchResult {
  id: number;
  name: string;
  material_number: string;
  manufacturer_number: string | null;
  description: string | null;
  location: string | null;
  quantity: number;
  images: string[];
  score: number;
  textScore: number;
  imageScore: number | null;
  matchedFields: string[];
  /** Human readable Arabic reasons explaining the match. */
  reasons: string[];
  lastMovement: {
    change: number;
    quantity_before: number;
    quantity_after: number;
    reason: string | null;
    created_at: string;
  } | null;
}

function apiKey(): string {
  const key = process.env['LOVABLE_API_KEY'];
  if (!key) throw new Error("خدمة الذكاء الاصطناعي غير مهيأة");
  return key;
}

async function callGateway(body: unknown): Promise<string> {
  const resp = await fetch(GATEWAY, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!resp.ok) {
    if (resp.status === 429) throw new Error("تم تجاوز حد الطلبات، حاول بعد قليل");
    if (resp.status === 402) throw new Error("الرصيد غير كافٍ لتحليل الصور");
    const t = await resp.text().catch(() => "");
    throw new Error(`فشل تحليل الصورة (${resp.status}): ${t.slice(0, 160)}`);
  }
  const json = (await resp.json()) as { choices?: { message?: { content?: string } }[] };
  return json?.choices?.[0]?.message?.content ?? "";
}

function parseJson<T>(raw: string, fallback: T): T {
  const cleaned = raw.replace(/```json|```/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) return fallback;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    return fallback;
  }
}

export interface ImageAnalysis {
  ocrText: string;
  tokens: string[];
  /** Shape / geometry / distinctive-details description (color intentionally excluded). */
  visualDescription: string;
  shape: string;
  codes: string[];
  brands: string[];
  colors: string[];
}

const strArr = (v: unknown, max = 20): string[] =>
  Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, max) : [];

/**
 * Stage 1+2: read the photo.
 * Priority order: overall shape → dimensions/proportions → distinctive details →
 * printed text (OCR) → codes/part numbers → brand. Color is captured separately
 * and is NEVER used as a matching requirement.
 */
export async function analyzeImage(dataUrl: string): Promise<ImageAnalysis> {
  const content = await callGateway({
    model: VISION_MODEL,
    reasoning_effort: "none",
    messages: [
      {
        role: "system",
        content:
          "You inspect photos of industrial/electrical spare parts for a warehouse catalog. " +
          "Analyse in this priority order: (1) overall shape, (2) dimensions/proportions/geometry, " +
          "(3) distinctive details (terminals, knobs, mounting, connectors, housing style), " +
          "(4) any printed text, (5) numbers/letters/symbols, (6) manufacturer part number, " +
          "(7) material number, (8) brand names. Colour is only auxiliary metadata — describe it " +
          "separately and NEVER treat colour as part of the identity of the part. " +
          "Return ONLY compact JSON: " +
          '{"shape":"shape/geometry/proportions/details, colour-free English description",' +
          '"ocr_text":"all visible printed text exactly as seen, space separated",' +
          '"codes":["part numbers, model codes, ratings such as GVP-16 or 50A, exactly as printed"],' +
          '"brands":["manufacturer/brand names visible"],' +
          '"colors":["dominant colours"],' +
          '"tokens":["useful search tokens: codes, brand, part type words (English and Arabic)"]}. ' +
          "Never invent text that is not visible; use empty values when nothing is readable.",
      },
      {
        role: "user",
        content: [
          {
            type: "text",
            text: "Identify this spare part: describe its shape and details without colour, then extract every printed text, code and brand.",
          },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
  });
  const parsed = parseJson<{
    shape?: string;
    ocr_text?: string;
    codes?: unknown;
    brands?: unknown;
    colors?: unknown;
    tokens?: unknown;
  }>(content, {});

  const codes = strArr(parsed.codes, 12);
  const brands = strArr(parsed.brands, 6);
  const tokens = Array.from(new Set([...codes, ...brands, ...strArr(parsed.tokens, 20)])).slice(0, 24);
  const shape = String(parsed.shape ?? "").trim();

  return {
    ocrText: String(parsed.ocr_text ?? "").trim(),
    tokens,
    visualDescription: shape,
    shape,
    codes,
    brands,
    colors: strArr(parsed.colors, 5),
  };
}

export function publicImageUrl(supabaseUrl: string, key: string): string {
  if (!key) return "";
  if (key.startsWith("http")) return key;
  return `${supabaseUrl.replace(/\/$/, "")}/storage/v1/object/public/parts-images/${key
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`;
}

/**
 * Stage 3: visually compare the uploaded photo against stored catalog photos.
 * Scoring is explicitly colour-blind: shape/geometry/details/printed text only.
 */
export async function compareWithStoredImages(
  dataUrl: string,
  candidates: { id: number; imageUrl: string }[],
  batchSize = 8,
): Promise<Record<number, ImageMatch>> {
  const batches: { id: number; imageUrl: string }[][] = [];
  for (let i = 0; i < candidates.length; i += batchSize) batches.push(candidates.slice(i, i + batchSize));
  // Limit concurrency (3 at a time) to avoid gateway rate limits that silently empty results.
  const out: Record<number, ImageMatch> = {};
  for (let i = 0; i < batches.length; i += 3) {
    const parts = await Promise.all(batches.slice(i, i + 3).map((b) => compareBatch(dataUrl, b)));
    Object.assign(out, ...parts);
  }
  return out;
}

async function compareBatch(
  dataUrl: string,
  candidates: { id: number; imageUrl: string }[],
): Promise<Record<number, ImageMatch>> {
  if (!candidates.length) return {};
  const content: any[] = [
    {
      type: "text",
      text:
        "IMAGE A is a photo of an unknown spare part. The following numbered images are stored catalog photos of known parts.\n" +
        "Decide for each candidate whether it is the SAME part as IMAGE A, judging ONLY by:\n" +
        "1. overall shape and silhouette, 2. engineering design and geometry, 3. apparent dimensions and proportions, " +
        "4. openings, holes and slots, 5. screws, bolts, terminals and connectors, 6. arrangement/layout of components, " +
        "7. distinctive features (knobs, mounting feet, housing style), 8. visible marks and symbols, 9. printed text (auxiliary only).\n" +
        "Be robust to: different camera angle, lighting, background, scale inside the frame, distance, partial view of the part, " +
        "and a stored photo that looks different from the new photo. Text is NOT required — a part with no visible text must still be matched by shape.\n" +
        "CRITICAL RULE: colour differences must be IGNORED. The same part may be photographed black, white, grey or any other colour, " +
        "or under different lighting. Never lower a score because the colour differs, and never raise a score merely because the colour matches.\n" +
        "SIZE RULE: the part may appear larger or smaller, closer or farther, cropped or rotated — compare proportions and structure, never absolute size in the frame. " +
        "A candidate may be shown in several photos (same id repeated = different views of the same part); score it by its best-matching view.\n" +
        "Scoring scale: 90-100 = certainly the same part model; 70-89 = very likely same/equivalent model; 45-69 = same type of part with similar design; below 45 = different part. Be strict and discriminative between similar-looking candidates.\n" +
        'Return ONLY JSON: {"scores":[{"id":<candidate id>,"shape":<0-100>,"details":<0-100>,"text":<0-100>,"similarity":<0-100 overall, colour-free>,' +
        '"reasons":["short English reasons, e.g. same body shape, same terminal layout, text GVP-16 matches, colour difference ignored"]}]}',
    },
    { type: "image_url", image_url: { url: dataUrl } },
  ];
  for (const c of candidates) {
    content.push({ type: "text", text: `Candidate id ${c.id}:` });
    content.push({ type: "image_url", image_url: { url: c.imageUrl } });
  }

  try {
    const body = { model: VISION_MODEL, reasoning_effort: "none", messages: [{ role: "user", content }] };
    let raw: string;
    try {
      raw = await callGateway(body);
    } catch (e: any) {
      if (!/حد الطلبات|\(5\d\d\)/.test(String(e?.message))) throw e;
      await new Promise((r) => setTimeout(r, 2000 + Math.random() * 1000));
      raw = await callGateway(body);
    }
    const parsed = parseJson<{
      scores?: { id?: number; shape?: number; details?: number; text?: number; similarity?: number; reasons?: unknown }[];
    }>(raw, {});
    const out: Record<number, ImageMatch> = {};
    for (const s of parsed.scores ?? []) {
      const id = Number(s?.id);
      if (!Number.isFinite(id)) continue;
      const nums = [s?.shape, s?.details, s?.text, s?.similarity]
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n) && n >= 0);
      if (!nums.length) continue;
      const shape = Number.isFinite(Number(s?.shape)) ? Number(s?.shape) : null;
      const details = Number.isFinite(Number(s?.details)) ? Number(s?.details) : null;
      const text = Number.isFinite(Number(s?.text)) ? Number(s?.text) : null;
      const overall = Number.isFinite(Number(s?.similarity)) ? Number(s?.similarity) : null;
      // shape and details dominate; overall from the model is a sanity anchor.
      const parts: { v: number; w: number }[] = [];
      if (shape !== null) parts.push({ v: shape, w: 0.45 });
      if (details !== null) parts.push({ v: details, w: 0.25 });
      // OCR remains in rankByText, not in visual confidence: unreadable text
      // must not penalize geometry or a different photograph of the same part.
      if (overall !== null) parts.push({ v: overall, w: 0.3 });
      const wsum = parts.reduce((a, p) => a + p.w, 0) || 1;
      const value = parts.reduce((a, p) => a + p.v * p.w, 0) / wsum;
      out[id] = {
        score: Math.max(0, Math.min(100, value)) / 100,
        reasons: strArr(s?.reasons, 4),
      };
    }
    return out;
  } catch (error) {
    throw error; // Never silently report a service failure as "no similar images".
  }
}

/** Stage 4: OCR/text-driven ranking over the catalog. */
export function rankByText(items: VisualCandidate[], analysis: ImageAnalysis, limit = 15) {
  const query = [analysis.ocrText, analysis.codes.join(" "), analysis.brands.join(" ")].filter(Boolean).join(" ");
  if (!query.trim()) return [];
  return rankItems(items, query, analysis.tokens, limit);
}

const FIELD_AR: Record<string, string> = {
  name: "الاسم متطابق",
  material_number: "رقم المادة متطابق",
  manufacturer_number: "الرقم المصنعي متطابق",
  description: "الوصف متقارب",
};

/** Stage 5: merge image matching + OCR/text search into one confidence score. */
export function mergeResults(
  textRanked: { item: VisualCandidate; score: number; hits: { field: string; score: number }[] }[],
  imageScores: Record<number, ImageMatch>,
  byId: Map<number, VisualCandidate>,
): VisualSearchResult[] {
  const map = new Map<number, VisualSearchResult>();

  const put = (item: VisualCandidate, textScore: number, image: ImageMatch | null, fields: string[]) => {
    const imageScore = image?.score ?? null;
    let combined: number;
    if (imageScore === null) combined = textScore;
    else if (textScore === 0) combined = imageScore; // pure visual match — no text required
    else {
      // Text (OCR / part numbers) is the strongest identity signal, shape confirms it.
      // Visual similarity is primary; OCR/text is an auxiliary boost.
      combined = Math.min(1, imageScore * 0.7 + textScore * 0.4);
      combined = Math.max(combined, imageScore, textScore * 0.85);
    }

    const reasons: string[] = [];
    for (const f of fields) if (FIELD_AR[f]) reasons.push(`✓ ${FIELD_AR[f]}`);
    if (imageScore !== null) {
      if (imageScore >= 0.7) reasons.push("✓ الشكل والأبعاد متطابقة");
      else if (imageScore >= 0.45) reasons.push("✓ الشكل متقارب");
      reasons.push("✓ اختلاف اللون تم تجاهله");
    }
    for (const r of image?.reasons ?? []) reasons.push(`• ${r}`);

    map.set(item.id, {
      id: item.id,
      name: item.name,
      material_number: item.material_number,
      manufacturer_number: item.manufacturer_number ?? null,
      description: item.description ?? null,
      location: item.location,
      quantity: item.quantity,
      images: item.images,
      score: Math.round(Math.min(1, combined) * 100) / 100,
      textScore: Math.round(textScore * 100) / 100,
      imageScore: imageScore === null ? null : Math.round(imageScore * 100) / 100,
      matchedFields: fields,
      reasons: reasons.slice(0, 6),
      lastMovement: null,
    });
  };

  for (const r of textRanked) {
    put(r.item, r.score, imageScores[r.item.id] ?? null, r.hits.map((h) => h.field));
  }
  for (const [idStr, match] of Object.entries(imageScores)) {
    const id = Number(idStr);
    if (map.has(id)) continue;
    const item = byId.get(id);
    if (item && match.score >= 0.3) put(item, 0, match, ["image"]);
  }

  return Array.from(map.values()).sort((a, b) => b.score - a.score);
}
