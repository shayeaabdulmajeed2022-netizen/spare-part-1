import { supabase } from "@/integrations/supabase/client";
import { getTable, getTableTimestamp, isOffline, setTable } from "@/lib/local-db";

export interface Material {
  id: number;
  name: string;
  material_number: string;
  location: string | null;
  quantity: number;
  manufacturer_number: string | null;
  description: string | null;
  images: string[];
  created_at: string;
  updated_at: string;
}

export interface Order {
  id: number;
  material_number: string;
  order_number: string;
  order_status: string;
  quantity: number;
  material_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface Indent {
  id: number;
  indent_no: string;
  ordered_date: string | null;
  code: string | null;
  description: string | null;
  name_of_materials: string | null;
  quantity_no: number;
  sp: string | null;
  pr: string | null;
  status: string | null;
  note: string | null;
  images: string[];
  baseline_qty?: number | null;
  notified_qty?: number;
  supplied?: boolean;
  supplied_qty?: number | null;
  actual_qty?: number | null;
  supply_status?: string | null;
  supplied_at?: string | null;
  supplied_by?: string | null;
  supply_note?: string | null;
  converted_at?: string | null;
  converted_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StockMovement {
  id: number;
  material_id: number | null;
  material_number: string;
  material_name: string | null;
  change: number;
  quantity_before: number;
  quantity_after: number;
  reason: string | null;
  reference: string | null;
  created_at: string;
}

const BUCKET = "parts-images";

export function imageUrl(key: string): string {
  if (!key) return "";
  if (key.startsWith("http")) return key;
  return supabase.storage.from(BUCKET).getPublicUrl(key).data.publicUrl;
}

export async function uploadFile(path: string, file: File): Promise<string> {
  const key = `${path}/${Date.now()}-${file.name.replace(/[^\w.\-]/g, "_")}`;
  const { error } = await supabase.storage.from(BUCKET).upload(key, file, {
    contentType: file.type || "image/jpeg",
    upsert: false,
  });
  if (error) throw error;
  return key;
}

function normalizeImages(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as string[];
  if (typeof raw === "string") {
    try { const v = JSON.parse(raw); return Array.isArray(v) ? v : []; } catch { return []; }
  }
  return [];
}

async function fetchAll(table: string, orderCol = "id"): Promise<any[]> {
  const pageSize = 1000;
  let from = 0;
  const all: any[] = [];
  while (true) {
    const { data, error } = await (supabase as any)
      .from(table)
      .select("*")
      .order(orderCol, { ascending: false })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }
  return all;
}

/**
 * Offline-First reads:
 * - بدون اتصال: تُعرض النسخة المحلية فوراً دون أي طلب للشبكة.
 * - مع اتصال: يُقرأ من الخادم ثم تُحفظ نسخة محلية دائمة؛ وإن فشل الطلب تُستخدم النسخة المحلية.
 */
export async function readCache<T>(name: string): Promise<T[] | null> {
  return getTable<T>(name);
}

export function cacheTimestamp(name: string): Promise<number | null> {
  return getTableTimestamp(name);
}

async function withCache<T>(name: string, loader: () => Promise<T[]>): Promise<T[]> {
  if (isOffline()) {
    const cached = await getTable<T>(name);
    if (cached) return cached;
    throw new Error("لا يوجد اتصال ولا توجد نسخة محلية محفوظة بعد");
  }
  try {
    const rows = await loader();
    await setTable(name, rows);
    return rows;
  } catch (err) {
    const cached = await getTable<T>(name);
    if (cached) return cached;
    throw err;
  }
}

/** قراءة أي جدول مع نسخة محلية دائمة للعمل بدون إنترنت. */
export const cachedRead = withCache;

export async function listMaterials(): Promise<Material[]> {
  return withCache("materials", async () => {
    const rows = await fetchAll("materials");
    return rows.map((m: any) => ({ ...m, images: normalizeImages(m.images) })) as Material[];
  });
}

export async function listOrders(): Promise<Order[]> {
  return withCache("orders", () => fetchAll("orders") as Promise<Order[]>);
}

export async function listIndents(): Promise<Indent[]> {
  return withCache("indents", async () => {
    const rows = await fetchAll("indents");
    return rows.map((i: any) => ({ ...i, images: normalizeImages(i.images) })) as Indent[];
  });
}

export async function listStockMovements(): Promise<StockMovement[]> {
  return withCache("stock_movements", () => fetchAll("stock_movements", "created_at") as Promise<StockMovement[]>);
}

export interface HistoryMovement {
  id: number;
  material_number: string;
  material_name: string | null;
  posting_date: string;
  quantity: number;
  amount: number;
}

/** HISTORY (stagnant_movements) — مخزّن محلياً أيضاً. */
export async function listHistoryMovements(): Promise<HistoryMovement[]> {
  return withCache("stagnant_movements", async () => {
    const pageSize = 1000;
    let from = 0;
    const all: HistoryMovement[] = [];
    while (true) {
      const { data, error } = await supabase
        .from("stagnant_movements")
        .select("id, material_number, material_name, posting_date, quantity, amount")
        .order("posting_date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, from + pageSize - 1);
      if (error) throw error;
      const rows = (data ?? []) as HistoryMovement[];
      all.push(...rows);
      if (rows.length < pageSize) break;
      from += pageSize;
    }
    return all;
  });
}
