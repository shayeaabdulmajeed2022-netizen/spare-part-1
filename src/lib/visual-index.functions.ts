import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { embedImages, VisualGatewayError } from "./visual-embedding.server";
import { publicImageUrl } from "./visual-search.server";
import { IMAGE_EMBEDDING_MODEL } from "./visual-embedding";

// Called only by an explicit image search, never by rendering or an interval.
export const prepareVisualIndex = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const db = context.supabase;
    const { data: allowed, error: permissionError } = await db.rpc("has_permission", { _user_id: context.userId, _permission: "visual_search_view" });
    if (permissionError || !allowed) throw new Error("لا تملك صلاحية البحث بالصورة");
    const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
    const { data: state, error: stateError } = await db.from("visual_index_state").select("paused,pause_message").eq("id", 1).single();
    if (stateError) throw new Error(stateError.message);
    if (state.paused) throw new Error(state.pause_message ?? "فهرسة الصور متوقفة");
    const token = crypto.randomUUID();
    const { data: acquired, error: leaseError } = await admin.rpc("acquire_visual_index_lease", { token });
    if (leaseError) throw new Error(leaseError.message);
    if (!acquired) return { ready: false, completed: 0, total: 0, busy: true };
    try {
      const attached: { material_id: number; image_key: string }[] = [];
      const indexed = new Set<string>();
      for (let offset = 0; ; offset += 1000) {
        const { data: rows, error } = await db.from("materials").select("id,images").order("id").range(offset, offset + 999);
        if (error) throw new Error(error.message);
        for (const row of rows ?? []) {
          for (const key of new Set(Array.isArray(row.images) ? row.images.filter((x): x is string => typeof x === "string" && !!x) : [])) {
            attached.push({ material_id: row.id, image_key: key });
          }
        }
        if ((rows?.length ?? 0) < 1000) break;
      }
      for (let offset = 0; ; offset += 1000) {
        const { data: rows, error } = await db.from("material_image_embeddings").select("material_id,image_key").eq("model", IMAGE_EMBEDDING_MODEL).order("id").range(offset, offset + 999);
        if (error) throw new Error(error.message);
        for (const row of rows ?? []) indexed.add(JSON.stringify([row.material_id, row.image_key]));
        if ((rows?.length ?? 0) < 1000) break;
      }
      const pending = attached.filter((row) => !indexed.has(JSON.stringify([row.material_id, row.image_key])));
      const work = pending.slice(0, 24);
      const base = process.env["SUPABASE_URL"] ?? "";
      for (let offset = 0; offset < work.length; offset += 4) {
        const batch = work.slice(offset, offset + 4);
        const vectors = await embedImages(batch.map((row) => publicImageUrl(base, row.image_key)), db);
        // Recheck attachment after provider work so concurrent removal cannot resurrect a stale image.
        const { data: current, error: readError } = await db.from("materials").select("id,images").in("id", batch.map((row) => row.material_id));
        if (readError) throw new Error(readError.message);
        const valid = batch.flatMap((row, i) => {
          const material = current?.find((m) => m.id === row.material_id);
          if (!Array.isArray(material?.images) || !material.images.includes(row.image_key)) return [];
          return [{ ...row, model: IMAGE_EMBEDDING_MODEL, embedding: JSON.stringify(vectors[i]) }];
        });
        if (valid.length) {
          const { error } = await admin.from("material_image_embeddings").upsert(valid, { onConflict: "material_id,image_key,model" });
          if (error) throw new Error(error.message);
        }
      }
      return { ready: pending.length <= work.length, completed: attached.length - pending.length + work.length, total: attached.length, busy: false };
    } catch (error) {
      if (error instanceof VisualGatewayError && (error.status === 402 || error.status === 403 || error.status === 404 || error.status === 401)) {
        await admin.from("visual_index_state").update({ paused: true, pause_kind: error.kind, pause_message: error.message }).eq("id", 1);
      }
      throw error;
    } finally {
      await admin.from("visual_index_state").update({ lease_token: null, lease_until: null }).eq("id", 1).eq("lease_token", token);
    }
  });