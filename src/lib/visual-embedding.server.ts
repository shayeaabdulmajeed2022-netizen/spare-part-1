import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { IMAGE_EMBEDDING_MODEL, imageEmbeddingInput, orderedImageVectors } from "./visual-embedding";

export class VisualGatewayError extends Error {
  constructor(public status: number, message: string, public kind = "terminal") { super(message); }
}

export async function embedImages(urls: string[], db: SupabaseClient<Database>) {
  const { data: state, error } = await db.from("visual_index_state").select("paused,pause_message").eq("id", 1).single();
  if (error) throw new Error(error.message);
  if (state.paused) throw new Error(state.pause_message ?? "فهرسة الصور متوقفة وتحتاج استعادة الخدمة قبل طلب جديد");
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) throw new Error("خدمة فهرسة الصور غير مهيأة");
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await fetch("https://ai.gateway.lovable.dev/v1/embeddings", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Lovable-AIG-SDK": "fetch" },
      body: JSON.stringify({ model: IMAGE_EMBEDDING_MODEL, input: urls.map(imageEmbeddingInput), encoding_format: "float" }),
    });
    if (response.ok) {
      const json = await response.json() as { data?: { index: number; embedding: number[] }[] };
      return orderedImageVectors(json.data ?? [], urls.length);
    }
    const raw = await response.text();
    let message = raw.slice(0, 600);
    let kind = "terminal";
    try {
      const json = JSON.parse(raw);
      message = json.message ?? json.error?.message ?? message;
      kind = json.type ?? json.error?.type ?? kind;
    } catch { /* retain safe upstream message */ }
    if ((response.status === 429 || response.status >= 500) && attempt < 2) {
      const retryAfter = response.headers.get("Retry-After");
      const seconds = Number(retryAfter);
      const delay = retryAfter && !Number.isFinite(seconds) ? Math.max(0, Date.parse(retryAfter) - Date.now()) : seconds * 1000;
      await new Promise((r) => setTimeout(r, (delay > 0 ? delay : 1500 * 2 ** attempt) + Math.random() * 700));
      continue;
    }
    throw new VisualGatewayError(response.status, message || `تعذر تحليل الصور (${response.status})`, kind);
  }
  throw new Error("تعذر تحليل الصور");
}