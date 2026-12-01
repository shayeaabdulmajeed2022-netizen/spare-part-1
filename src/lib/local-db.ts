import { createStore, get, set, del, keys } from "idb-keyval";

/**
 * Local Database (IndexedDB) — التخزين المحلي الدائم للبيانات.
 * يُستخدم كمصدر أول للعرض (Offline-First) ثم يُحدَّث من الخادم عند توفر الاتصال.
 */

const store = typeof indexedDB !== "undefined" ? createStore("spare-parts-offline", "kv") : null;

export type TableName =
  | "materials"
  | "indents"
  | "orders"
  | "stock_movements"
  | "stagnant_movements"
  | "notifications";

type Snapshot<T> = { at: number; rows: T[] };

export function isOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  if (!store) return undefined;
  try {
    return await get<T>(key, store);
  } catch {
    return undefined;
  }
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  if (!store) return;
  try {
    await set(key, value, store);
  } catch {}
}

export async function kvDel(key: string): Promise<void> {
  if (!store) return;
  try {
    await del(key, store);
  } catch {}
}

export async function kvKeys(prefix: string): Promise<string[]> {
  if (!store) return [];
  try {
    const all = await keys<string>(store);
    return all.filter((k) => typeof k === "string" && k.startsWith(prefix));
  } catch {
    return [];
  }
}

const tableKey = (t: string) => `table:${t}`;

/** اقرأ آخر نسخة محفوظة من جدول (أو null إن لم توجد). */
export async function getTable<T>(table: TableName | string): Promise<T[] | null> {
  const snap = await kvGet<Snapshot<T>>(tableKey(table));
  if (snap && Array.isArray(snap.rows)) return snap.rows;
  // ترحيل من النسخة القديمة (localStorage)
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(`offline-cache:${table}`) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.rows)) {
        await setTable(table, parsed.rows);
        localStorage.removeItem(`offline-cache:${table}`);
        return parsed.rows as T[];
      }
    }
  } catch {}
  return null;
}

export async function getTableTimestamp(table: TableName | string): Promise<number | null> {
  const snap = await kvGet<Snapshot<unknown>>(tableKey(table));
  return snap?.at ?? null;
}

/** احفظ نسخة كاملة من جدول محلياً وحدّث وقت آخر مزامنة. */
export async function setTable(table: TableName | string, rows: unknown[]): Promise<void> {
  await kvSet(tableKey(table), { at: Date.now(), rows } satisfies Snapshot<unknown>);
  await touchLastSync();
}

/** Bulk preparation must surface quota/storage failures rather than claim success. */
export async function setTableVerified(table: string, rows: unknown[]): Promise<void> {
  if (!store) throw new Error("التخزين المحلي غير متاح على هذا الجهاز");
  const snapshot = { at: Date.now(), rows } satisfies Snapshot<unknown>;
  await set(tableKey(table), snapshot, store);
  const saved = await get<Snapshot<unknown>>(tableKey(table), store);
  if (saved?.at !== snapshot.at || saved.rows.length !== rows.length) {
    throw new Error("تعذر التحقق من حفظ البيانات على الجهاز");
  }
}

/** عدّل صفوف جدول محلياً (للتحديث المتفائل أثناء انقطاع الاتصال). */
export async function patchTable<T extends Record<string, any>>(
  table: TableName | string,
  fn: (rows: T[]) => T[],
): Promise<void> {
  const rows = (await getTable<T>(table)) ?? [];
  const snap = await kvGet<Snapshot<T>>(tableKey(table));
  await kvSet(tableKey(table), { at: snap?.at ?? Date.now(), rows: fn(rows) });
}

// ---- آخر مزامنة ----
const LAST_SYNC_KEY = "meta:last-sync";
const syncListeners = new Set<(at: number | null) => void>();

export async function getLastSync(): Promise<number | null> {
  return (await kvGet<number>(LAST_SYNC_KEY)) ?? null;
}

export async function touchLastSync(): Promise<void> {
  if (isOffline()) return;
  const at = Date.now();
  await kvSet(LAST_SYNC_KEY, at);
  syncListeners.forEach((fn) => fn(at));
}

export function onLastSyncChange(fn: (at: number | null) => void): () => void {
  syncListeners.add(fn);
  return () => {
    syncListeners.delete(fn);
  };
}
