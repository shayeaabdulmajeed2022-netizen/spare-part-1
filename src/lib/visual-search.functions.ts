import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { embedImages } from "./visual-embedding.server";
import { topVisualResults } from "./visual-embedding";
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

    const { data: allowed, error: permissionError } = await supabase.rpc("has_permission", { _user_id: context.userId, _permission: "visual_search_view" });
    if (permissionError || !allowed) throw new Error("لا تملك صلاحية البحث بالصورة");

    // 1) Read the photo: OCR text + visual description.
    const analysis = await analyzeImage(data.dataUrl);

    // 2) Load the catalog (RLS applies — read-only, no inventory side effects).
    const items: VisualCandidate[] = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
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

    // Retrieve by image content across the entire persistent index, not names or OCR.
    const [queryVector] = await embedImages([data.dataUrl], supabase);
    const { data: nearest, error: matchError } = await supabase.rpc("match_material_images", {
      query_embedding: JSON.stringify(queryVector), match_count: 100,
    });
    if (matchError) throw new Error(matchError.message);
    const picked = new Map<number, { id: number; image_key: string }>();
    for (const hit of nearest ?? []) {
      const material = byId.get(hit.material_id);
      if (!material || !material.images.includes(hit.image_key) || picked.has(hit.material_id)) continue;
      picked.set(hit.material_id, { id: hit.material_id, image_key: hit.image_key });
      if (picked.size >= 16) break;
    }

    const supabaseUrl = process.env['SUPABASE_URL'] ?? "";
    const imageScores = supabaseUrl
      ? await compareWithStoredImages(
          data.dataUrl,
          Array.from(picked.values())
            .map((c) => ({ id: c.id, imageUrl: publicImageUrl(supabaseUrl, c.image_key) }))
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
        const parts = [];
        for (const group of groups) parts.push(await compareWithStoredImages(data.dataUrl, group, 3));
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

    // 4) OCR-driven textual ranking + 5) merge of image + text signals.
    const textRanked = rankByText(items, analysis, 15);
    const results = topVisualResults(mergeResults(textRanked, imageScores, byId));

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
