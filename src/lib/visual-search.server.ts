import { rankItems, type MatchableItem } from "@/lib/ocr-match";

const GATEWAY = "https://ai.gateway.lovable.dev/v1/chat/completions";
const VISION_MODEL = "google/gemini-3.6-flash";

export interface VisualCandidate extends MatchableItem {
  location: string | null;
  quantity: number;
  images: string[];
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
}

/** Stage 0: read the photo — OCR any printed text plus a short visual description. */
export async function analyzeImage(dataUrl: string): Promise<ImageAnalysis> {
  const content = await callGateway({
    model: VISION_MODEL,
    reasoning_effort: "none",
    messages: [
      {
        role: "system",
        content:
          "You inspect photos of industrial/electrical spare parts. Return ONLY compact JSON: " +
          '{"ocr_text":"all visible printed text exactly as seen, space separated","tokens":["useful search tokens: part numbers, model codes, brand, key words (English and Arabic)"],"visual_description":"short English description of the part type, shape, color, connectors"}. ' +
          "Never invent text that is not visible. If no text is visible use an empty ocr_text.",
      },
      {
        role: "user",
        content: [
          { type: "text", text: "Extract the printed text and describe this spare part." },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
  });
  const parsed = parseJson<{ ocr_text?: string; tokens?: string[]; visual_description?: string }>(content, {});
  return {
    ocrText: String(parsed.ocr_text ?? "").trim(),
    tokens: Array.isArray(parsed.tokens) ? parsed.tokens.map(String).filter(Boolean).slice(0, 20) : [],
    visualDescription: String(parsed.visual_description ?? "").trim(),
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
 * Stage 1: visually compare the uploaded photo against stored item photos.
 * Returns a map of material id -> similarity 0..1.
 */
export async function compareWithStoredImages(
  dataUrl: string,
  candidates: { id: number; imageUrl: string }[],
): Promise<Record<number, number>> {
  if (!candidates.length) return {};
  const content: any[] = [
    {
      type: "text",
      text:
        "IMAGE A is a photo of an unknown spare part. The following numbered images are stored catalog photos. " +
        "Compare each numbered image with IMAGE A and rate visual similarity of the physical part (shape, type, color, connectors) from 0 to 100. " +
        'Return ONLY JSON: {"scores":[{"id":<candidate id>,"similarity":<0-100>}]}',
    },
    { type: "image_url", image_url: { url: dataUrl } },
  ];
  for (const c of candidates) {
    content.push({ type: "text", text: `Candidate id ${c.id}:` });
    content.push({ type: "image_url", image_url: { url: c.imageUrl } });
  }

  try {
    const raw = await callGateway({
      model: VISION_MODEL,
      reasoning_effort: "none",
      messages: [{ role: "user", content }],
    });
    const parsed = parseJson<{ scores?: { id?: number; similarity?: number }[] }>(raw, {});
    const out: Record<number, number> = {};
    for (const s of parsed.scores ?? []) {
      const id = Number(s?.id);
      const sim = Number(s?.similarity);
      if (Number.isFinite(id) && Number.isFinite(sim)) out[id] = Math.max(0, Math.min(100, sim)) / 100;
    }
    return out;
  } catch {
    return {}; // image comparison is best-effort; OCR path still works
  }
}

/** Stage 2: OCR-driven textual ranking over the catalog. */
export function rankByText(items: VisualCandidate[], analysis: ImageAnalysis, limit = 15) {
  const query = [analysis.ocrText, analysis.tokens.join(" ")].filter(Boolean).join(" ");
  if (!query.trim()) return [];
  return rankItems(items, query, analysis.tokens, limit);
}

export function mergeResults(
  textRanked: { item: VisualCandidate; score: number; hits: { field: string; score: number }[] }[],
  imageScores: Record<number, number>,
  byId: Map<number, VisualCandidate>,
): VisualSearchResult[] {
  const map = new Map<number, VisualSearchResult>();

  const put = (item: VisualCandidate, textScore: number, imageScore: number | null, fields: string[]) => {
    const combined =
      imageScore === null
        ? textScore
        : textScore === 0
          ? imageScore * 0.9
          : Math.min(1, Math.max(textScore, imageScore) * 0.75 + Math.min(textScore, imageScore) * 0.35);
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
      lastMovement: null,
    });
  };

  for (const r of textRanked) {
    put(r.item, r.score, imageScores[r.item.id] ?? null, r.hits.map((h) => h.field));
  }
  for (const [idStr, sim] of Object.entries(imageScores)) {
    const id = Number(idStr);
    if (map.has(id)) continue;
    const item = byId.get(id);
    if (item && sim >= 0.4) put(item, 0, sim, ["image"]);
  }

  return Array.from(map.values()).sort((a, b) => b.score - a.score);
}
