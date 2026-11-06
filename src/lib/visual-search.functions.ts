import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { rankItems } from "@/lib/ocr-match";
import {
  analyzeImage,
  compareWithStoredImages,
  mergeResults,
  publicImageUrl,
  rankByText,
  type VisualCandidate,
  type VisualSearchResult,
} from "@/lib/visual-search.server";

export const visualSearchMaterials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { dataUrl: string; hints?: { id: number; sim: number }[] }) => {
    const dataUrl = String(d?.dataUrl ?? "");
    if (!dataUrl.startsWith("data:image/")) throw new Error("صورة غير صالحة");
    if (dataUrl.length > 8_000_000) throw new Error("حجم الصورة كبير جدًا");
    const hints = Array.isArray(d?.hints)
      ? d.hints
          .map((h) => ({ id: Number(h?.id), sim: Math.max(0, Math.min(1, Number(h?.sim))) }))
          .filter((h) => Number.isFinite(h.id) && Number.isFinite(h.sim))
          .slice(0, 60)
      : [];
    return { dataUrl, hints };
  })
  .handler(async ({ data, context }): Promise<{
    ocrText: string;
    visualDescription: string;
    tokens: string[];
    results: VisualSearchResult[];
  }> => {
    const { supabase } = context;

    // 1) Read the photo: OCR text + visual description.
    const analysis = await analyzeImage(data.dataUrl);

    // 2) Load the catalog (RLS applies — read-only, no inventory side effects).
    const items: VisualCandidate[] = [];
    const pageSize = 1000;
    for (let from = 0; from < 20000; from += pageSize) {
      const { data: rows, error } = await supabase
        .from("materials")
        .select("id, name, material_number, manufacturer_number, description, location, quantity, images")
        .order("id", { ascending: true })
        .range(from, from + pageSize - 1);
      if (error) throw new Error(error.message);
      const list = rows ?? [];
      for (const r of list as any[]) {
        items.push({
          id: r.id,
          name: r.name ?? "",
          material_number: r.material_number ?? "",
          manufacturer_number: r.manufacturer_number ?? null,
          description: r.description ?? null,
          location: r.location ?? null,
          quantity: r.quantity ?? 0,
          images: Array.isArray(r.images) ? (r.images as string[]) : [],
        });
      }
      if (list.length < pageSize) break;
    }

    const byId = new Map(items.map((i) => [i.id, i]));

    // 3) Image matching stage — compare against stored photos of the most plausible items.
    //    Candidates come from OCR text first, then from the colour-free shape description.
    // Visual candidates do NOT depend on text: text hits first, then shape-described
    // matches, then the rest of the photographed catalog (capped), all compared visually.
    const withImages = items.filter((i) => i.images.length > 0);
    const MAX = 64;
    const picked = new Map<number, VisualCandidate>();
    // Fingerprint pre-screen over ALL photographed items (computed on the device).
    const hintSim = new Map(data.hints.map((h) => [h.id, h.sim]));
    for (const h of data.hints.slice(0, 32)) {
      const it = byId.get(h.id);
      if (it && it.images.length) picked.set(it.id, it);
    }
    for (const r of rankByText(withImages, analysis, 10)) picked.set(r.item.id, r.item);
    if (analysis.shape) {
      for (const r of rankItems(withImages, analysis.shape, analysis.tokens, 16)) {
        if (picked.size >= MAX) break;
        picked.set(r.item.id, r.item);
      }
    }
    for (const i of withImages) {
      if (picked.size >= MAX) break;
      picked.set(i.id, i);
    }
    const imageCandidates = Array.from(picked.values());

    const supabaseUrl = process.env['SUPABASE_URL'] ?? "";
    const imageScores = supabaseUrl
      ? await compareWithStoredImages(
          data.dataUrl,
          imageCandidates
            .map((c) => ({ id: c.id, imageUrl: publicImageUrl(supabaseUrl, c.images[0] ?? "") }))
            .filter((c) => !!c.imageUrl),
        )
      : {};

    // 3b) Precision pass: re-check the strongest visual candidates against ALL their
    //     stored photos (other angles/colours) and keep the best evidence per item.
    if (supabaseUrl) {
      const top = Object.entries(imageScores)
        .sort((a, b) => b[1].score - a[1].score)
        .slice(0, 8)
        .map(([id]) => byId.get(Number(id)))
        .filter((c): c is VisualCandidate => !!c);
      const groups = top
        .map((c) => c.images.slice(0, 3).map((img) => ({ id: c.id, imageUrl: publicImageUrl(supabaseUrl, img) })).filter((x) => !!x.imageUrl))
        .filter((g) => g.length);
      if (groups.length) {
        const parts = await Promise.all(groups.map((g) => compareWithStoredImages(data.dataUrl, g, 3)));
        const refined: Record<number, { score: number; reasons: string[] }> = Object.assign({}, ...parts);
        for (const [idStr, m] of Object.entries(refined)) {
          const id = Number(idStr);
          const prev = imageScores[id];
          imageScores[id] = !prev
            ? m
            : { score: Math.max(m.score, (prev.score + m.score) / 2), reasons: m.reasons.length ? m.reasons : prev.reasons };
        }
      }
    }

    // 3c) Near-identical photo (e.g. an image taken from inside the app) → certain match.
    for (const [id, sim] of hintSim) {
      if (sim < 0.9) continue;
      const boosted = Math.min(1, 0.85 + (sim - 0.9) * 1.5);
      const prev = imageScores[id];
      if (!prev || prev.score < boosted) {
        imageScores[id] = { score: boosted, reasons: ["Near-identical to stored catalog photo", ...(prev?.reasons ?? [])].slice(0, 4) };
      }
    }

    // 4) OCR-driven textual ranking + 5) merge of image + text signals.
    const textRanked = rankByText(items, analysis, 15);
    const results = mergeResults(textRanked, imageScores, byId).slice(0, 5);

    // 5) Attach last stock movement for the returned items (read-only).
    if (results.length) {
      const { data: movements } = await supabase
        .from("stock_movements")
        .select("material_id, change, quantity_before, quantity_after, reason, created_at")
        .in("material_id", results.map((r) => r.id))
        .order("created_at", { ascending: false })
        .limit(500);
      const seen = new Set<number>();
      for (const m of (movements ?? []) as any[]) {
        if (m.material_id == null || seen.has(m.material_id)) continue;
        seen.add(m.material_id);
        const target = results.find((r) => r.id === m.material_id);
        if (target) {
          target.lastMovement = {
            change: m.change,
            quantity_before: m.quantity_before,
            quantity_after: m.quantity_after,
            reason: m.reason ?? null,
            created_at: m.created_at,
          };
        }
      }
    }

    return {
      ocrText: analysis.ocrText,
      visualDescription: analysis.visualDescription,
      tokens: analysis.tokens,
      results,
    };
  });
