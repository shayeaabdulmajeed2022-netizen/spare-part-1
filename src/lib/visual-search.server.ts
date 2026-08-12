import { rankItems, type MatchableItem } from "@/lib/ocr-match";

const GATEWAY = "https://ai.gateway.lovable.dev/v1/chat/completions";
const VISION_MODEL = "google/gemini-3.6-flash";

export interface VisualCandidate extends MatchableItem {
  location: string | null;
  quantity: number;
  images: string[];
}

export interface ImageScore {
  /** Final color-agnostic similarity 0..1 */
  similarity: number;
  shape: number;
  proportions: number;
  details: number;
  text: number;
  color: number;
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
  /** Human readable Arabic explanations of why this item matched. */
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
  visualDescription: string;
  /** General shape of the part (color-independent). */
  shape: string;
  /** Dimensions / proportions / geometry note. */
  proportions: string;
  /** Distinctive features: connectors, knobs, terminals, mounting. */
  features: string[];
  /** Alphanumeric codes read from the part (part numbers, ratings). */
  codes: string[];
  /** Brand / manufacturer names read from the part. */
  brands: string[];
  /** Color is auxiliary information only — never a matching requirement. */
  colors: string[];
}

/**
 * Stage 0: read the photo. Priority order: shape → proportions → distinctive
 * details → printed text (OCR) → codes → brand. Color is recorded but is
 * explicitly NOT a matching criterion.
 */
export async function analyzeImage(dataUrl: string): Promise<ImageAnalysis> {
  const content = await callGateway({
    model: VISION_MODEL,
    reasoning_effort: "none",
    messages: [
      {
        role: "system",
        content:
          "You inspect photos of industrial/electrical spare parts for a warehouse catalog search. " +
          "Analyze in this priority order: (1) overall shape of the part, (2) dimensions/proportions/geometry, " +
          "(3) distinctive details (connectors, terminals, knobs, buttons, mounting clips, housing style), " +
          "(4) printed text, (5) numbers/letters/symbols, (6) manufacturer part number, (7) material number, (8) brand and key words. " +
          "COLOR IS AUXILIARY ONLY: the same part is often sold or repainted in different colors — never treat color as identifying. " +
          "Return ONLY compact JSON: " +
          '{"shape":"short color-free description of the general shape","proportions":"aspect ratio / relative size / geometry",' +
          '"features":["distinctive detail", "..."],"ocr_text":"all visible printed text exactly as seen, space separated",' +
          '"codes":["alphanumeric codes, part numbers, ratings exactly as printed"],"brands":["manufacturer names"],' +
          '"tokens":["useful search tokens: part numbers, model codes, brand, key words (English and Arabic)"],' +
          '"colors":["observed colors"],"visual_description":"short English color-free description of the part type, shape, connectors"}. ' +
          "Never invent text that is not visible. If no text is visible use an empty ocr_text.",
      },
      {
        role: "user",
        content: [
          { type: "text", text: "Analyze this spare part: shape first, then details, then extract every printed character." },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
  });
  const parsed = parseJson<{
    ocr_text?: string;
    tokens?: string[];
    visual_description?: string;
    shape?: string;
    proportions?: string;
    features?: string[];
    codes?: string[];
    brands?: string[];
    colors?: string[];
  }>(content, {});

  const list = (v: unknown, max = 12) =>
    Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, max) : [];

  const codes = list(parsed.codes);
  const brands = list(parsed.brands, 5);
  const baseTokens = list(parsed.tokens, 20);

  return {
    ocrText: String(parsed.ocr_text ?? "").trim(),
    tokens: Array.from(new Set([...codes, ...brands, ...baseTokens])).slice(0, 24),
    visualDescription: String(parsed.visual_description ?? "").trim(),
    shape: String(parsed.shape ?? "").trim(),
    proportions: String(parsed.proportions ?? "").trim(),
    features: list(parsed.features, 8),
    codes,
    brands,
    colors: list(parsed.colors, 5),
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
 * Stage 1: color-agnostic visual comparison of the uploaded photo against stored
 * catalog photos. The model rates shape, proportions, distinctive details and
 * printed text separately; color contributes at most a small bonus.
 */
export async function compareWithStoredImages(
  dataUrl: string,
  candidates: { id: number; imageUrl: string; label?: string }[],
): Promise<Record<number, ImageScore>> {
  if (!candidates.length) return {};
  const content: any[] = [
    {
      type: "text",
      text:
        "IMAGE A (the next image) is a photo of an unknown spare part. The following numbered images are stored catalog photos. " +
        "Compare each numbered catalog image with IMAGE A and rate 0-100 for EACH of: " +
        "shape (overall form), proportions (aspect ratio / geometry), details (connectors, terminals, knobs, mounting, housing style), " +
        "text (printed markings/codes that appear on both), color (color similarity). " +
        "CRITICAL RULE: color must NOT affect your judgement of whether it is the same part. The identical part is frequently produced in " +
        "black, white, grey, blue or red. A black part and a white part with the same shape, proportions, details and markings ARE the same part. " +
        "Never lower shape/proportions/details/text scores because of a color difference. " +
        'Return ONLY JSON: {"scores":[{"id":<candidate id>,"shape":0-100,"proportions":0-100,"details":0-100,"text":0-100,"color":0-100,"reason":"very short English reason"}]}',
    },
    { type: "image_url", image_url: { url: dataUrl } },
  ];
  for (const c of candidates) {
    content.push({ type: "text", text: `Candidate id ${c.id}${c.label ? ` (${c.label})` : ""}:` });
    content.push({ type: "image_url", image_url: { url: c.imageUrl } });
  }

  try {
    const raw = await callGateway({
      model: VISION_MODEL,
      reasoning_effort: "none",
      messages: [{ role: "user", content }],
    });
    const parsed = parseJson<{
      scores?: { id?: number; shape?: number; proportions?: number; details?: number; text?: number; color?: number; reason?: string }[];
    }>(raw, {});
    const out: Record<number, ImageScore> = {};
    const unit = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) / 100 : 0;
    };
    for (const s of parsed.scores ?? []) {
      const id = Number(s?.id);
      if (!Number.isFinite(id)) continue;
      const shape = unit(s?.shape);
      const proportions = unit(s?.proportions);
      const details = unit(s?.details);
      const text = unit(s?.text);
      const color = unit(s?.color);
      // Color-agnostic weighting: shape dominates, color contributes a tiny bonus only.
      const core = shape * 0.42 + proportions * 0.2 + details * 0.22 + text * 0.16;
      const similarity = Math.min(1, core + color * 0.05);

      const reasons: string[] = [];
      if (shape >= 0.7) reasons.push("الشكل متطابق");
      if (proportions >= 0.7) reasons.push("الأبعاد/النسب متقاربة");
      if (details >= 0.7) reasons.push("التفاصيل المميزة متطابقة");
      if (text >= 0.7) reasons.push("الكتابة على القطعة متطابقة");
      if (core >= 0.55 && color < 0.5) reasons.push("اختلاف اللون تم تجاهله");

      out[id] = { similarity, shape, proportions, details, text, color, reasons };
    }
    return out;
  } catch {
    return {}; // image comparison is best-effort; OCR path still works
  }
}

/** Stage 2: OCR-driven textual ranking over the catalog. */
export function rankByText(items: VisualCandidate[], analysis: ImageAnalysis, limit = 15) {
  const query = [analysis.ocrText, analysis.codes.join(" "), analysis.brands.join(" "), analysis.tokens.join(" ")]
    .filter(Boolean)
    .join(" ");
  if (!query.trim()) return [];
  return rankItems(items, query, analysis.tokens, limit);
}

const FIELD_REASON: Record<string, string> = {
  material_number: "رقم المادة متطابق",
  manufacturer_number: "الرقم المصنعي متطابق",
  name: "اسم الصنف متطابق",
  description: "الوصف متوافق",
};

export function mergeResults(
  textRanked: { item: VisualCandidate; score: number; hits: { field: string; score: number }[] }[],
  imageScores: Record<number, ImageScore>,
  byId: Map<number, VisualCandidate>,
): VisualSearchResult[] {
  const map = new Map<number, VisualSearchResult>();

  const put = (item: VisualCandidate, textScore: number, img: ImageScore | null, fields: string[]) => {
    const imageScore = img?.similarity ?? null;
    const combined =
      imageScore === null
        ? textScore
        : textScore === 0
          ? imageScore * 0.9
          : Math.min(1, Math.max(textScore, imageScore) * 0.75 + Math.min(textScore, imageScore) * 0.35);

    const reasons = [
      ...(img?.reasons ?? []),
      ...fields.map((f) => FIELD_REASON[f]).filter(Boolean),
    ];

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
      reasons: Array.from(new Set(reasons)).slice(0, 5),
      lastMovement: null,
    });
  };

  for (const r of textRanked) {
    put(r.item, r.score, imageScores[r.item.id] ?? null, r.hits.map((h) => h.field));
  }
  for (const [idStr, img] of Object.entries(imageScores)) {
    const id = Number(idStr);
    if (map.has(id)) continue;
    const item = byId.get(id);
    // Shape-driven acceptance: a strong shape/detail match alone is enough.
    if (item && (img.similarity >= 0.4 || img.shape >= 0.75)) put(item, 0, img, ["image"]);
  }

  return Array.from(map.values()).sort((a, b) => b.score - a.score);
}
