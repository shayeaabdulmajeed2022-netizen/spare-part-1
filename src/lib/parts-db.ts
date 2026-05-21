import { supabase } from "@/integrations/supabase/client";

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

export async function listMaterials(): Promise<Material[]> {
  const rows = await fetchAll("materials");
  return rows.map((m: any) => ({ ...m, images: normalizeImages(m.images) }));
}

export async function listOrders(): Promise<Order[]> {
  return await fetchAll("orders");
}

export async function listIndents(): Promise<Indent[]> {
  const rows = await fetchAll("indents");
  return rows.map((i: any) => ({ ...i, images: normalizeImages(i.images) }));
}

export async function listStockMovements(): Promise<StockMovement[]> {
  return await fetchAll("stock_movements", "created_at");
}
