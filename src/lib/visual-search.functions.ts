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
  .inputValidator((d: { dataUrl: string }) => {
    const dataUrl = String(d?.dataUrl ?? "");
    if (!dataUrl.startsWith("data:image/")) throw new Error("صورة غير صالحة");
    if (dataUrl.length > 8_000_000) throw new Error("حجم الصورة كبير جدًا");
    return { dataUrl };
  })
  .handler(async ({ data, context }): Promise<{
    ocrText: string;
    visualDescription: string;
    shape: string;
    proportions: string;
    features: string[];
    codes: string[];
    brands: string[];
    colors: string[];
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
    //    Candidates come from OCR/codes first, then from a shape/feature description,
    //    so a part with no readable text can still be matched by its form.
    const withImages = items.filter((i) => i.images.length > 0);
    let imageCandidates = rankByText(withImages, analysis, 6).map((r) => r.item);
    const shapeQuery = [analysis.shape, analysis.proportions, analysis.features.join(" "), analysis.visualDescription]
      .filter(Boolean)
      .join(" ");
    if (imageCandidates.length < 8 && shapeQuery) {
      const extra = rankItems(withImages, shapeQuery, analysis.features, 12)
        .map((r) => r.item)
        .filter((i) => !imageCandidates.some((c) => c.id === i.id));
      imageCandidates = [...imageCandidates, ...extra].slice(0, 8);
    }

    const supabaseUrl = process.env['SUPABASE_URL'] ?? "";
    const imageScores = supabaseUrl
      ? await compareWithStoredImages(
          data.dataUrl,
          imageCandidates
            .map((c) => ({ id: c.id, imageUrl: publicImageUrl(supabaseUrl, c.images[0] ?? ""), label: c.material_number }))
            .filter((c) => !!c.imageUrl),
        )
      : {};

    // 4) OCR-driven textual ranking + merge.
    const textRanked = rankByText(items, analysis, 15);
    const results = mergeResults(textRanked, imageScores, byId).slice(0, 8);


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
      shape: analysis.shape,
      proportions: analysis.proportions,
      features: analysis.features,
      codes: analysis.codes,
      brands: analysis.brands,
      colors: analysis.colors,
      tokens: analysis.tokens,
      results,
    };
  });
