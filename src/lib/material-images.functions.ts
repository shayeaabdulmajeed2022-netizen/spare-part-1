import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function requireImagePermission(context: {
  supabase: { rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown }> };
  userId: string;
}) {
  const { data: allowed } = await context.supabase.rpc("has_permission", {
    _user_id: context.userId,
    _permission: "image_suggestions_view",
  });
  if (!allowed) throw new Error("Forbidden: لا تملك صلاحية اقتراح الصور");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

const BUCKET = "parts-images";

export const listMaterialsWithoutImages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { limit?: number; offset?: number }) => ({
    limit: Math.min(Math.max(d?.limit ?? 12, 1), 48),
    offset: Math.max(d?.offset ?? 0, 0),
  }))
  .handler(async ({ data, context }) => {
    const supabaseAdmin = await requireImagePermission(context);
    // Fetch a page of materials where images is empty.
    const { data: rows, error, count } = await supabaseAdmin
      .from("materials")
      .select("id, name, material_number, manufacturer_number, description, location, quantity, images", { count: "exact" })
      .or("images.eq.[],images.is.null")
      .order("id", { ascending: true })
      .range(data.offset, data.offset + data.limit - 1);
    if (error) throw new Error(error.message);
    return {
      items: (rows ?? []).map((r) => ({
        id: r.id as number,
        name: r.name as string,
        material_number: r.material_number as string,
        manufacturer_number: (r.manufacturer_number ?? null) as string | null,
        description: (r.description ?? null) as string | null,
        location: (r.location ?? null) as string | null,
        quantity: (r.quantity ?? 0) as number,
      })),
      total: count ?? 0,
    };
  });

function buildPrompt(m: {
  name: string;
  material_number?: string | null;
  manufacturer_number?: string | null;
  description?: string | null;
  location?: string | null;
}) {
  const specs: string[] = [];
  if (m.name) specs.push(`Item type (visual reference only, DO NOT render): ${m.name}`);
  if (m.manufacturer_number) specs.push(`Manufacturer part number (DO NOT render): ${m.manufacturer_number}`);
  if (m.material_number) specs.push(`Material code (DO NOT render): ${m.material_number}`);
  if (m.description) specs.push(`Full technical description (use for visual accuracy, DO NOT render any text): ${m.description}`);
  if (m.location) specs.push(`Storage location context (DO NOT render): ${m.location}`);

  const parts = [
    `Hyper-realistic, ultra-detailed product catalog photograph of an industrial / electrical spare part.`,
    `Use ALL the following specifications to render the EXACT part with maximum visual precision — correct shape, proportions, materials, color, connectors, terminals, mounting, and any distinguishing features implied by the description and part number:`,
    ...specs,
    `Professional product photography: centered composition, sharp focus on every detail, soft studio lighting, subtle shadow, clean pure white seamless background, high resolution, photorealistic textures (metal, plastic, ceramic as appropriate).`,
    `STRICT: The image MUST contain absolutely NO text, NO letters, NO words, NO numbers, NO Arabic characters, NO English characters, NO labels, NO captions, NO watermarks, NO logos, NO stickers, NO writing of any kind on the product or background. Pure visual product only, no people, no hands, no tools, no packaging.`,
  ];
  return parts.join("\n");
}

async function searchProductImageOnWeb(m: {
  name: string;
  material_number?: string | null;
  manufacturer_number?: string | null;
  description?: string | null;
}): Promise<{ url: string; bytes: Uint8Array; contentType: string } | null> {
  const fcKey = process.env.FIRECRAWL_API_KEY;
  if (!fcKey) return null;
  // Build multiple query variants to maximize accuracy; try most-specific first.
  const descShort = (m.description || "").replace(/\s+/g, " ").trim().slice(0, 120);
  const queries = [
    [m.manufacturer_number, m.name, "product image"].filter(Boolean).join(" "),
    [m.manufacturer_number, descShort].filter(Boolean).join(" "),
    [m.name, descShort, "datasheet product photo"].filter(Boolean).join(" "),
    [m.material_number, m.name].filter(Boolean).join(" "),
  ].filter((q) => q && q.length > 2);

  const seen = new Set<string>();
  for (const query of queries) {
    if (seen.has(query)) continue;
    seen.add(query);
    try {
      const resp = await fetch("https://api.firecrawl.dev/v2/search", {
        method: "POST",
        headers: { Authorization: `Bearer ${fcKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          limit: 5,
          scrapeOptions: { formats: ["markdown"], onlyMainContent: true },
        }),
      });
      if (!resp.ok) continue;
      const json: any = await resp.json();
      const results: any[] = json?.data?.web ?? json?.data ?? [];
      const imgRegex = /!\[[^\]]*\]\((https?:\/\/[^)\s]+\.(?:png|jpg|jpeg|webp|gif)(?:\?[^)\s]*)?)\)/i;
      const candidates: string[] = [];
      for (const r of results) {
        const og = r?.metadata?.ogImage || r?.metadata?.["og:image"];
        if (og && typeof og === "string") candidates.push(og);
        const md: string = r?.markdown ?? "";
        const match = md.match(imgRegex);
        if (match?.[1]) candidates.push(match[1]);
      }
      for (const url of candidates) {
        try {
          const img = await fetch(url);
          if (!img.ok) continue;
          const ct = img.headers.get("content-type") || "image/jpeg";
          if (!ct.startsWith("image/")) continue;
          const buf = new Uint8Array(await img.arrayBuffer());
          if (buf.byteLength < 4000) continue; // skip tiny icons/sprites
          return { url, bytes: buf, contentType: ct };
        } catch {
          continue;
        }
      }
    } catch {
      continue;
    }
  }
  return null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export const generateMaterialImageSuggestion = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { materialId: number; mode?: "auto" | "web" | "ai" }) => ({
    materialId: Number(d.materialId),
    mode: (d.mode ?? "auto") as "auto" | "web" | "ai",
  }))
  .handler(async ({ data, context }) => {
    const supabaseAdmin = await requireImagePermission(context);
    const { data: row, error } = await supabaseAdmin
      .from("materials")
      .select("id, name, material_number, manufacturer_number, description, location")
      .eq("id", data.materialId)
      .single();
    if (error || !row) throw new Error(error?.message || "Material not found");

    // 1) Try web search via Firecrawl first (auto or web mode)
    if (data.mode === "auto" || data.mode === "web") {
      const web = await searchProductImageOnWeb(row as any);
      if (web) {
        const b64 = bytesToBase64(web.bytes);
        const mime = web.contentType.split(";")[0].trim() || "image/jpeg";
        return {
          b64,
          dataUrl: `data:${mime};base64,${b64}`,
          source: "web" as const,
          sourceUrl: web.url,
          contentType: mime,
        };
      }
      if (data.mode === "web") throw new Error("لم يتم العثور على صورة من الويب");
    }

    // 2) AI generation (auto fallback or ai mode)
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) throw new Error("LOVABLE_API_KEY not configured");
    const prompt = buildPrompt(row as any);
    const resp = await fetch("https://ai.gateway.lovable.dev/v1/images/generations", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash-image",
        messages: [{ role: "user", content: prompt }],
        modalities: ["image", "text"],
      }),
    });
    if (!resp.ok) {
      const t = await resp.text().catch(() => "");
      if (resp.status === 429) throw new Error("تم تجاوز حد الطلبات، حاول بعد قليل");
      if (resp.status === 402) throw new Error("الرصيد غير كافٍ لتوليد الصور");
      throw new Error(`AI gateway error ${resp.status}: ${t.slice(0, 200)}`);
    }
    const json = (await resp.json()) as { data?: { b64_json?: string }[] };
    const b64 = json?.data?.[0]?.b64_json;
    if (!b64) throw new Error("لم يتم استلام صورة من النموذج");
    return {
      b64,
      dataUrl: `data:image/png;base64,${b64}`,
      source: "ai" as const,
      sourceUrl: null,
      contentType: "image/png",
    };
  });

export const approveMaterialImage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: { materialId: number; b64: string; contentType?: string; source?: string }) => ({
    materialId: Number(d.materialId),
    b64: String(d.b64),
    contentType: String(d.contentType || "image/png"),
    source: String(d.source || "ai"),
  }))
  .handler(async ({ data, context }) => {
    const supabaseAdmin = await requireImagePermission(context);
    const bytes = Uint8Array.from(atob(data.b64), (c) => c.charCodeAt(0));
    const extMap: Record<string, string> = {
      "image/png": "png", "image/jpeg": "jpg", "image/jpg": "jpg",
      "image/webp": "webp", "image/gif": "gif",
    };
    const ext = extMap[data.contentType] || "png";
    const key = `materials/${data.materialId}/${Date.now()}-${data.source}.${ext}`;
    const { error: upErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(key, bytes, { contentType: data.contentType, upsert: false });
    if (upErr) throw new Error(upErr.message);

    const { data: row, error: selErr } = await supabaseAdmin
      .from("materials")
      .select("images")
      .eq("id", data.materialId)
      .single();
    if (selErr || !row) throw new Error(selErr?.message || "Material not found");

    const current: string[] = Array.isArray((row as any).images) ? ((row as any).images as string[]) : [];
    const next = [...current, key];
    const { error: updErr } = await supabaseAdmin
      .from("materials")
      .update({ images: next })
      .eq("id", data.materialId);
    if (updErr) throw new Error(updErr.message);

    return { key, ok: true };
  });
