import { createServerFn } from "@tanstack/react-start";
import { supabaseAdmin } from "@/integrations/supabase/client.server";

const BUCKET = "parts-images";

export const listMaterialsWithoutImages = createServerFn({ method: "GET" })
  .inputValidator((d: { limit?: number; offset?: number }) => ({
    limit: Math.min(Math.max(d?.limit ?? 12, 1), 48),
    offset: Math.max(d?.offset ?? 0, 0),
  }))
  .handler(async ({ data }) => {
    // Fetch a page of materials where images is empty.
    const { data: rows, error, count } = await supabaseAdmin
      .from("materials")
      .select("id, name, material_number, manufacturer_number, description, images", { count: "exact" })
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
      })),
      total: count ?? 0,
    };
  });

function buildPrompt(m: {
  name: string;
  manufacturer_number?: string | null;
  description?: string | null;
}) {
  const parts = [
    `High-quality product catalog photo of an industrial spare part: "${m.name}".`,
    m.manufacturer_number ? `Manufacturer part number: ${m.manufacturer_number}.` : "",
    m.description ? `Description: ${m.description}.` : "",
    "Professional product photography, centered, sharp focus, soft studio lighting, clean pure white background, no text, no watermark, no logos, no people.",
  ].filter(Boolean);
  return parts.join(" ");
}

export const generateMaterialImageSuggestion = createServerFn({ method: "POST" })
  .inputValidator((d: { materialId: number }) => ({ materialId: Number(d.materialId) }))
  .handler(async ({ data }) => {
    const apiKey = process.env.LOVABLE_API_KEY;
    if (!apiKey) throw new Error("LOVABLE_API_KEY not configured");

    const { data: row, error } = await supabaseAdmin
      .from("materials")
      .select("id, name, manufacturer_number, description")
      .eq("id", data.materialId)
      .single();
    if (error || !row) throw new Error(error?.message || "Material not found");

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
    return { b64, dataUrl: `data:image/png;base64,${b64}` };
  });

export const approveMaterialImage = createServerFn({ method: "POST" })
  .inputValidator((d: { materialId: number; b64: string }) => ({
    materialId: Number(d.materialId),
    b64: String(d.b64),
  }))
  .handler(async ({ data }) => {
    const bytes = Uint8Array.from(atob(data.b64), (c) => c.charCodeAt(0));
    const key = `materials/${data.materialId}/${Date.now()}-ai.png`;
    const { error: upErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(key, bytes, { contentType: "image/png", upsert: false });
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
