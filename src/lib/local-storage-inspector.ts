import { createStore, get, keys } from "idb-keyval";
import { departmentCacheKey } from "./department-scope";
import { setTableVerified, touchLastSync } from "./local-db";
import { getQueue } from "./offline-queue";
import { supabase } from "./department-client";
import { offlinePlan, type OfflineRow } from "./offline-preparation";
import type { PermissionKey } from "./permissions";

export interface LocalCacheStat {
  name: string;
  entries: number;
  bytes: number;
}

export interface LocalStorageSnapshot {
  supported: boolean;
  quotaBytes: number;
  usageBytes: number;
  remainingBytes: number;
  caches: LocalCacheStat[];
  indexedDbBytes: number;
  indexedDbEntries: number;
  indexedDbTables: LocalCacheStat[];
  localStorageBytes: number;
  pendingQueueCount: number;
}

const offlineStore =
  typeof indexedDB !== "undefined" ? createStore("spare-parts-offline", "kv") : null;

function estimateJsonBytes(value: unknown): number {
  try {
    const str = JSON.stringify(value);
    return new TextEncoder().encode(str).length;
  } catch {
    return 0;
  }
}

export async function inspectLocalStorage(): Promise<LocalStorageSnapshot> {
  let supported = false;
  let quotaBytes = 0;
  let usageBytes = 0;

  if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      supported = true;
      quotaBytes = Number(est.quota ?? 0);
      usageBytes = Number(est.usage ?? 0);
    } catch {
      supported = false;
    }
  }

  const cachesList: LocalCacheStat[] = [];
  if (typeof window !== "undefined" && "caches" in window) {
    try {
      const names = await caches.keys();
      for (const name of names) {
        const cache = await caches.open(name);
        const requests = await cache.keys();
        let total = 0;
        // Sample up to 250 responses per cache so UI stays snappy even with huge image caches.
        const sample = requests.slice(0, 250);
        for (const req of sample) {
          try {
            const res = await cache.match(req);
            if (!res) continue;
            const lenHeader = res.headers.get("content-length");
            if (lenHeader && Number(lenHeader) > 0) {
              total += Number(lenHeader);
            } else {
              const blob = await res.clone().blob();
              total += blob.size;
            }
          } catch {
            /* Ignore unreadable opaque entries. */
          }
        }
        const estimated =
          requests.length > sample.length && sample.length > 0
            ? Math.round((total / sample.length) * requests.length)
            : total;
        cachesList.push({ name, entries: requests.length, bytes: estimated });
      }
      cachesList.sort((a, b) => b.bytes - a.bytes);
    } catch {
      /* Cache Storage unavailable in restricted browser context. */
    }
  }

  let indexedDbBytes = 0;
  let indexedDbEntries = 0;
  const indexedDbTables: LocalCacheStat[] = [];
  if (offlineStore) {
    try {
      const allKeys = await keys<string>(offlineStore);
      indexedDbEntries = allKeys.length;
      for (const k of allKeys) {
        const val = await get<unknown>(k, offlineStore);
        const bytes = estimateJsonBytes(val);
        indexedDbBytes += bytes;
        const label = String(k).includes(":table:")
          ? String(k).split(":table:")[1] ?? String(k)
          : String(k);
        const rows =
          val && typeof val === "object" && "rows" in (val as Record<string, unknown>) &&
          Array.isArray((val as { rows?: unknown[] }).rows)
            ? ((val as { rows: unknown[] }).rows.length)
            : 1;
        indexedDbTables.push({ name: label, entries: rows, bytes });
      }
      indexedDbTables.sort((a, b) => b.bytes - a.bytes);
    } catch {
      /* IndexedDB unavailable. */
    }
  }

  let localStorageBytes = 0;
  if (typeof localStorage !== "undefined") {
    try {
      const enc = new TextEncoder();
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) ?? "";
        const v = localStorage.getItem(k) ?? "";
        localStorageBytes += enc.encode(k + v).length;
      }
    } catch {
      /* Blocked storage. */
    }
  }

  let pendingQueueCount = 0;
  try {
    pendingQueueCount = getQueue().length;
  } catch {
    pendingQueueCount = 0;
  }

  return {
    supported,
    quotaBytes,
    usageBytes,
    remainingBytes: Math.max(0, quotaBytes - usageBytes),
    caches: cachesList,
    indexedDbBytes,
    indexedDbEntries,
    indexedDbTables,
    localStorageBytes,
    pendingQueueCount,
  };
}

/**
 * Deletes a single Cache Storage bucket (e.g. `material-images` or `static-assets`).
 * Strictly NEVER touches `offline-queue` or unsynced operations.
 */
export async function clearCacheByName(name: string): Promise<boolean> {
  if (typeof window === "undefined" || !("caches" in window)) return false;
  return caches.delete(name);
}

/**
 * Clears all Cache Storage buckets while keeping IndexedDB snapshots and
 * `offline-queue` completely untouched.
 */
export async function clearAllCacheStorage(): Promise<number> {
  if (typeof window === "undefined" || !("caches" in window)) return 0;
  const names = await caches.keys();
  let removed = 0;
  for (const name of names) {
    if (await caches.delete(name)) removed += 1;
  }
  return removed;
}

/**
 * Rebuilds local IndexedDB snapshots for the active department strictly from Supabase.
 * Refuses to run if `offline-queue` has pending operations so no unsynced data is ever lost.
 */
export async function rebuildDepartmentLocalData(options: {
  can: (key: PermissionKey) => boolean;
  userId: string;
  departmentId: string;
}): Promise<{ tablesUpdated: number; rowsSaved: number }> {
  if (!navigator.onLine) throw new Error("اتصل بالإنترنت لإعادة بناء البيانات المحلية");
  if (getQueue().length > 0) {
    throw new Error(
      "توجد عمليات معلّقة في offline-queue لم تُزامن بعد. أكمل مزامنتها أولاً لحمايتها من الفقدان.",
    );
  }
  const plan = offlinePlan(options.can);
  let tablesUpdated = 0;
  let rowsSaved = 0;

  for (const dataset of plan.datasets) {
    const rows: OfflineRow[] = [];
    for (let start = 0; ; start += 1000) {
      const { data, error } = await supabase
        .from(dataset.table as "materials")
        .select("*")
        .order("id")
        .range(start, start + 999);
      if (error) throw new Error(`تعذر قراءة ${dataset.label}: ${error.message}`);
      rows.push(...((data ?? []) as unknown as OfflineRow[]));
      if ((data?.length ?? 0) < 1000) break;
    }
    const normalized =
      dataset.table === "materials" || dataset.table === "indents"
        ? rows.map((row) => {
            const raw = row["images"];
            let images: string[] = [];
            if (Array.isArray(raw)) {
              images = raw.filter((v): v is string => typeof v === "string" && v.length > 0);
            } else if (typeof raw === "string") {
              try {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                  images = parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
                }
              } catch {
                images = [];
              }
            }
            return { ...row, images };
          })
        : rows;
    await setTableVerified(dataset.table, normalized);
    tablesUpdated += 1;
    rowsSaved += normalized.length;
  }

  await touchLastSync();
  try {
    localStorage.setItem(
      departmentCacheKey("offline-prepared", {
        userId: options.userId,
        departmentId: options.departmentId,
      }),
      JSON.stringify({ at: Date.now(), rows: rowsSaved, rebuilt: true }),
    );
  } catch {
    /* Optional metadata update. */
  }
  return { tablesUpdated, rowsSaved };
}
