import type { PermissionKey } from "./permissions";

export type OfflinePath = "/" | "/indents" | "/local-orders" | "/out-of-stock" | "/stagnant" | "/history" | "/movements" | "/notifications" | "/visual-search" | "/auto-images" | "/users";
type Dataset = { table: string; label: string; permissions: PermissionKey[] };
const datasets: Dataset[] = [
  { table: "materials", label: "المواد", permissions: ["materials_view", "indents_view", "expired_items_view", "local_orders_view", "notifications_view", "visual_search_view", "image_suggestions_view"] },
  { table: "orders", label: "طلبات المواد", permissions: ["materials_view"] },
  { table: "indents", label: "الإندنتات والتوريد", permissions: ["indents_view", "expired_items_view", "materials_view"] },
  { table: "material_orders", label: "طلبات الأصناف المنتهية", permissions: ["expired_items_view"] },
  { table: "local_orders", label: "الطلبات المحلية", permissions: ["local_orders_view"] },
  { table: "stagnant_movements", label: "HISTORY", permissions: ["history_view", "expired_items_view", "materials_view"] },
  { table: "stagnant_items_movements", label: "الأصناف التي لم تُصرف", permissions: ["unissued_items_view"] },
  { table: "stock_movements", label: "أرشيف الحركة", permissions: ["movement_archive_view"] },
  { table: "notifications", label: "الإشعارات", permissions: ["notifications_view"] },
];
const pages: { path: OfflinePath; permission: PermissionKey }[] = [
  { path: "/", permission: "materials_view" }, { path: "/indents", permission: "indents_view" },
  { path: "/local-orders", permission: "local_orders_view" }, { path: "/out-of-stock", permission: "expired_items_view" },
  { path: "/stagnant", permission: "unissued_items_view" }, { path: "/history", permission: "history_view" },
  { path: "/movements", permission: "movement_archive_view" }, { path: "/notifications", permission: "notifications_view" },
  { path: "/visual-search", permission: "visual_search_view" }, { path: "/auto-images", permission: "image_suggestions_view" },
  { path: "/users", permission: "users_manage" },
];
export function offlinePlan(can: (key: PermissionKey) => boolean) {
  return { datasets: datasets.filter((d) => d.permissions.some(can)), pages: pages.filter((p) => can(p.permission)).map((p) => p.path) };
}
export type OfflineRow = Record<string, unknown>;
export type PreparationProgress = { phase: string; current: number; total: number; failed: number; rows: number };
export type PreparationResult = { rows: number; images: number; pages: number; failures: string[]; complete: boolean };
type PreparationIO = {
  read: (table: string) => Promise<OfflineRow[]>;
  save: (table: string, rows: OfflineRow[]) => Promise<void>;
  imageUrl: (key: string) => string;
  cacheImage: (url: string) => Promise<void>;
  cachePage: (path: OfflinePath) => Promise<void>;
};
export function attachedImages(rows: OfflineRow[]): string[] {
  const urls = new Set<string>();
  for (const row of rows) {
    let images = row["images"];
    if (typeof images === "string") { try { images = JSON.parse(images); } catch { images = []; } }
    if (Array.isArray(images)) for (const key of images) if (typeof key === "string" && key) urls.add(key);
  }
  return [...urls];
}
/** Adapter-based runner keeps failures visible and never mutates inventory or the queue. */
export async function runOfflinePreparation(
  plan: ReturnType<typeof offlinePlan>, io: PreparationIO, signal: AbortSignal,
  report: (progress: PreparationProgress) => void,
): Promise<PreparationResult> {
  const result: PreparationResult = { rows: 0, images: 0, pages: 0, failures: [], complete: false };
  const imageKeys = new Set<string>();
  let current = 0;
  let total = plan.datasets.length + plan.pages.length;
  const check = () => { if (signal.aborted) throw new Error("تم إيقاف التحميل؛ البيانات المحفوظة لم تُحذف"); };
  const progress = (phase: string) => report({ phase, current, total, failed: result.failures.length, rows: result.rows });
  for (const dataset of plan.datasets) {
    check(); progress(`تحميل ${dataset.label}`);
    try {
      const rows = await io.read(dataset.table);
      check(); await io.save(dataset.table, rows);
      result.rows += rows.length;
      attachedImages(rows).forEach((key) => imageKeys.add(key));
    } catch (e) { check(); result.failures.push(`${dataset.label}: ${e instanceof Error ? e.message : "فشل التحميل"}`); }
    current++; progress(`حفظ ${dataset.label}`);
  }
  const urls = [...new Set([...imageKeys].map(io.imageUrl).filter(Boolean))];
  total += urls.length;
  let next = 0;
  const labelForUrl = (url: string) => {
    try {
      const clean = new URL(url, "https://local.invalid").pathname;
      const name = clean.split("/").filter(Boolean).pop() ?? "";
      return name ? decodeURIComponent(name).slice(0, 40) : "";
    } catch {
      return "";
    }
  };
  const worker = async () => {
    while (next < urls.length) {
      check(); const index = next++; const url = urls[index];
      try { await io.cacheImage(url); result.images++; }
      catch (e) {
        check();
        const name = labelForUrl(url);
        const target = name ? `صورة ${index + 1} (${name})` : `صورة ${index + 1}`;
        result.failures.push(`${target}: ${e instanceof Error ? e.message : "فشل التحميل"}`);
      }
      current++; progress(`حفظ الصور (${result.images} / ${urls.length})`);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  for (const path of plan.pages) {
    check(); progress(`حفظ الصفحة ${path}`);
    try { await io.cachePage(path); result.pages++; }
    catch (e) { check(); result.failures.push(`الصفحة ${path}: ${e instanceof Error ? e.message : "فشل الحفظ"}`); }
    current++; progress(`حفظ الصفحة ${path}`);
  }
  result.complete = result.failures.length === 0;
  return result;
}