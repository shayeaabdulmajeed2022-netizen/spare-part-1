import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

async function assertSuperAdmin(context: { supabase: any; userId: string }) {
  const { data, error } = await context.supabase.rpc("is_super_admin", { _user_id: context.userId });
  if (error || data !== true) throw new Error("هذه العملية متاحة للمشرف العام فقط");
}

type Settings = {
  base_url: string | null; api_endpoint: string | null; sap_client: string | null; system_id: string | null;
  auth_method: string; username: string | null; secret: string | null; plant: string | null;
  storage_location: string | null; timeout_ms: number; mock_mode: boolean;
};

async function loadSettings(): Promise<Settings | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data } = await (supabaseAdmin as any).from("sap_integration_settings").select("*").eq("id", 1).maybeSingle();
  return data ?? null;
}

function publicView(s: Settings | null) {
  if (!s) return { configured: false, mock_mode: true, base_url: "", api_endpoint: "", sap_client: "300", system_id: "", auth_method: "basic", username: "", has_secret: false, plant: "", storage_location: "", timeout_ms: 30000 };
  const { secret, ...rest } = s;
  return { ...rest, base_url: rest.base_url ?? "", api_endpoint: rest.api_endpoint ?? "", sap_client: rest.sap_client ?? "", system_id: rest.system_id ?? "", username: rest.username ?? "", plant: rest.plant ?? "", storage_location: rest.storage_location ?? "", has_secret: !!secret, configured: !!(s.base_url && s.api_endpoint) };
}

export const getSapSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperAdmin(context as any);
    return publicView(await loadSettings());
  });

const settingsSchema = z.object({
  base_url: z.string().trim().max(500), api_endpoint: z.string().trim().max(500),
  sap_client: z.string().trim().max(10), system_id: z.string().trim().max(20),
  auth_method: z.enum(["basic", "bearer", "oauth"]), username: z.string().trim().max(200),
  secret: z.string().max(4000).optional(), plant: z.string().trim().max(20),
  storage_location: z.string().trim().max(20), timeout_ms: z.number().int().min(1000).max(120000),
  mock_mode: z.boolean(),
});

export const saveSapSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => settingsSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertSuperAdmin(context as any);
    if (data.base_url && !/^https:\/\//i.test(data.base_url)) throw new Error("يجب أن يبدأ عنوان SAP بـ https://");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const row: any = { id: 1, ...data, updated_at: new Date().toISOString(), updated_by: (context as any).claims?.email ?? null };
    if (!data.secret) delete row.secret;
    const { error } = await (supabaseAdmin as any).from("sap_integration_settings").upsert(row);
    if (error) throw new Error("تعذر حفظ الإعدادات");
    return publicView(await loadSettings());
  });

function authHeaders(s: Settings): Record<string, string> {
  const h: Record<string, string> = { Accept: "application/json" };
  if (s.auth_method === "basic" && s.username) h.Authorization = "Basic " + btoa(`${s.username}:${s.secret ?? ""}`);
  else if (s.secret) h.Authorization = "Bearer " + s.secret;
  return h;
}

function buildUrl(s: Settings) {
  const url = new URL(s.api_endpoint!.replace(/^\//, ""), s.base_url!.replace(/\/?$/, "/"));
  if (s.sap_client) url.searchParams.set("sap-client", s.sap_client);
  url.searchParams.set("$format", "json");
  const f: string[] = [];
  if (s.plant) f.push(`Plant eq '${s.plant.replace(/'/g, "")}'`);
  if (s.storage_location) f.push(`StorageLocation eq '${s.storage_location.replace(/'/g, "")}'`);
  if (f.length) url.searchParams.set("$filter", f.join(" and "));
  return url.toString();
}

type SapRow = { material_number: string; quantity: number; name?: string };

async function fetchSap(s: Settings): Promise<SapRow[]> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), s.timeout_ms || 30000);
  try {
    const res = await fetch(buildUrl(s), { headers: authHeaders(s), signal: ctrl.signal });
    if (res.status === 401 || res.status === 403) throw new Error("رفض SAP بيانات الدخول");
    if (!res.ok) throw new Error(`استجاب SAP بالخطأ ${res.status}`);
    const json: any = await res.json();
    const list: any[] = json?.d?.results ?? json?.value ?? (Array.isArray(json) ? json : []);
    const map = new Map<string, SapRow>();
    for (const r of list) {
      const mn = String(r.Material ?? r.MaterialNumber ?? r.material_number ?? "").replace(/^0+(?=\d)/, "").trim();
      if (!mn) continue;
      const q = Number(r.MatlWrhsStkQtyInMatlBaseUnit ?? r.UnrestrictedStock ?? r.Quantity ?? r.quantity ?? 0) || 0;
      const prev = map.get(mn);
      map.set(mn, { material_number: mn, quantity: (prev?.quantity ?? 0) + q, name: r.MaterialDescription ?? r.MaterialName });
    }
    return [...map.values()];
  } catch (e: any) {
    if (e?.name === "AbortError") throw new Error("انتهت مهلة الاتصال بـ SAP");
    throw e;
  } finally { clearTimeout(t); }
}

export const testSapConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperAdmin(context as any);
    const s = await loadSettings();
    if (!s || s.mock_mode) return { ok: true, message: "وضع الاختبار التجريبي مفعّل — الاتصال محاكى" };
    if (!s.base_url || !s.api_endpoint) return { ok: false, message: "أكمل عنوان SAP ونقطة الاتصال أولاً" };
    try { const rows = await fetchSap(s); return { ok: true, message: `تم الاتصال بنجاح — ${rows.length} صنف` }; }
    catch (e: any) { return { ok: false, message: e?.message ?? "فشل الاتصال" }; }
  });

export const runSapSync = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertSuperAdmin(context as any);
    const started = Date.now();
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const s = await loadSettings();
    const mock = !s || s.mock_mode;
    const { data: prof } = await admin.from("profiles").select("username, full_name, email").eq("id", (context as any).userId).maybeSingle();
    const userName = prof?.full_name || prof?.username || prof?.email || null;

    const local: { id: number; material_number: string; name: string; quantity: number }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await admin.from("materials").select("id, material_number, name, quantity").range(from, from + 999);
      if (error) throw new Error("تعذر قراءة المواد");
      local.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    const byMn = new Map(local.map((m) => [String(m.material_number).replace(/^0+(?=\d)/, "").trim(), m]));

    let status = "success", message: string | null = null;
    let rows: SapRow[] = [];
    try {
      if (mock) {
        const sample = [...local].sort(() => Math.random() - 0.5).slice(0, Math.min(5, local.length));
        rows = local.map((m) => ({ material_number: String(m.material_number), quantity: m.quantity }));
        for (const m of sample) {
          const r = rows.find((x) => x.material_number === String(m.material_number))!;
          r.quantity = Math.max(0, m.quantity + Math.floor(Math.random() * 7) - 2);
        }
      } else {
        if (!s?.base_url || !s.api_endpoint) throw new Error("بانتظار إعداد الاتصال بـ SAP");
        rows = await fetchSap(s);
      }
    } catch (e: any) { status = "failed"; message = e?.message ?? "فشل الاتصال"; }

    const diff: { material_number: string; name: string; old: number; new: number }[] = [];
    let updated = 0, unchanged = 0, failed = 0, notLocal = 0;
    for (const r of rows) {
      const m = byMn.get(r.material_number.replace(/^0+(?=\d)/, "").trim());
      if (!m) { notLocal++; continue; }
      if (Number(m.quantity) === r.quantity) { unchanged++; continue; }
      if (!mock) {
        const { error } = await admin.from("materials").update({ quantity: r.quantity }).eq("id", m.id);
        if (error) { failed++; continue; }
      }
      updated++;
      diff.push({ material_number: m.material_number, name: m.name, old: Number(m.quantity), new: r.quantity });
    }
    if (status === "success" && failed) status = "partial";
    if (mock && status === "success") message = "وضع تجريبي: لم تُعدّل أي كميات فعلية";
    const log = {
      user_id: (context as any).userId, user_name: userName, status, mock,
      total: rows.length, new_count: notLocal, updated_count: updated, unchanged_count: unchanged,
      failed_count: failed, duration_ms: Date.now() - started, message, changes_diff: diff.slice(0, 2000),
    };
    const { data: saved } = await admin.from("sap_sync_logs").insert(log).select("id, created_at").single();
    return { ...log, id: saved?.id ?? null, created_at: saved?.created_at ?? new Date().toISOString() };
  });
