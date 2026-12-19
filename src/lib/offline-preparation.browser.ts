import { del, set } from "idb-keyval";
import { supabase } from "@/lib/department-client";
import { authCacheKey } from "./auth-context";
import { departmentCacheKey, getDepartmentScope } from "./department-scope";
import { setTableVerified, touchLastSync } from "./local-db";
import { canViewMaterialPrices, type MaterialSupplyPrice } from "./material-prices";
import { imageUrl } from "./parts-db";
import { requireOfflineWorker } from "./pwa";
import { getQueue, flushQueue } from "./offline-queue";
import { offlinePlan, runOfflinePreparation, type OfflinePath, type OfflineRow, type PreparationProgress } from "./offline-preparation";
import type { PermissionKey } from "./permissions";

const IMAGE_EXT_RE = /\.(?:jpe?g|png|webp|gif|avif|svg|bmp)$/i;
const ASSET_REF_RE = /(?:src|href)=["'](\/assets\/[^"'?#]+(?:\?[^"']*)?)["']/gi;
const IMAGE_TABLES = new Set(["materials", "indents"]);

function normalizeRowImages(table: string, rows: OfflineRow[]): OfflineRow[] {
  if (!IMAGE_TABLES.has(table)) return rows;
  return rows.map((row) => {
    const raw = row["images"];
    let images: string[] = [];
    if (Array.isArray(raw)) {
      images = raw.filter((v): v is string => typeof v === "string" && v.length > 0);
    } else if (typeof raw === "string") {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) images = parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
      } catch {
        images = [];
      }
    }
    return { ...row, images };
  });
}

function isCacheableImageResponse(response: Response, url: string): boolean {
  if (!response.ok) return false;
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.startsWith("image/")) return true;
  if (!contentType || contentType.includes("application/octet-stream")) {
    try {
      return IMAGE_EXT_RE.test(new URL(url, window.location.origin).pathname);
    } catch {
      return false;
    }
  }
  return false;
}

function normalizePath(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  return trimmed || "/";
}

async function cacheHtmlAssets(html: string, staticCache: Cache, signal: AbortSignal): Promise<void> {
  const assetUrls = new Set<string>();
  ASSET_REF_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ASSET_REF_RE.exec(html)) !== null) {
    const rel = match[1];
    if (rel && /\.(?:js|css|woff2)$/i.test(rel.split("?")[0] ?? "")) {
      assetUrls.add(new URL(rel, window.location.origin).toString());
    }
  }
  await Promise.all(
    [...assetUrls].map(async (assetUrl) => {
      try {
        if (await staticCache.match(assetUrl)) return;
        const res = await fetch(assetUrl, { credentials: "same-origin", signal });
        if (res.ok) await staticCache.put(assetUrl, res);
      } catch {
        /* Route preload/runtime cache handles individual chunk fallbacks. */
      }
    }),
  );
}

export async function prepareOffline(options: {
  can: (key: PermissionKey) => boolean; userId: string; signal: AbortSignal;
  preload: (path: OfflinePath) => Promise<unknown>;
  report: (value: PreparationProgress) => void;
}) {
  if (!navigator.onLine) throw new Error("اتصل بالإنترنت أولًا لتحميل البيانات");
  if (getQueue().length) {
    await flushQueue();
    if (getQueue().length) throw new Error("توجد عمليات معلقة؛ أكمل مزامنتها قبل تنزيل نسخة جديدة");
  }
  const registration = await requireOfflineWorker();
  await navigator.storage?.persist?.();
  if (!localStorage.getItem(authCacheKey(options.userId))) {
    throw new Error("تعذر حفظ بيانات الدخول والصلاحيات؛ أعد تسجيل الدخول");
  }
  const initialScope = getDepartmentScope();
  if (!initialScope || initialScope.userId !== options.userId) {
    throw new Error("لم يتم تحديد قسم المستخدم؛ أعد تحميل الصفحة ثم حاول مرة أخرى");
  }
  const checkSession = async () => {
    if (options.signal.aborted) throw new Error("تم إيقاف التحميل");
    const { data } = await supabase.auth.getSession();
    if (data.session?.user.id !== options.userId) throw new Error("تغير حساب المستخدم؛ أعد بدء التحميل");
    const scope = getDepartmentScope();
    if (!scope || scope.userId !== options.userId || scope.departmentId !== initialScope.departmentId) {
      throw new Error("تغير القسم النشط؛ أعد بدء التحميل");
    }
    if (getQueue().length) throw new Error("ظهرت عمليات معلقة؛ أعد التحميل بعد مزامنتها");
  };
  const images = await caches.open("material-images");
  const pages = await caches.open(`workbox-runtime-${registration.scope}`);
  const staticAssets = await caches.open("static-assets");
  const result = await runOfflinePreparation(offlinePlan(options.can), {
    read: async (table) => {
      const rows: OfflineRow[] = [];
      for (let start = 0; ; start += 1000) {
        await checkSession();
        const { data, error } = await supabase
          .from(table as "materials")
          .select("*")
          .order("id")
          .range(start, start + 999)
          .abortSignal(options.signal);
        if (error) throw new Error(error.message);
        rows.push(...((data ?? []) as unknown as OfflineRow[]));
        if ((data?.length ?? 0) < 1000) break;
      }
      return normalizeRowImages(table, rows);
    },
    save: async (table, rows) => {
      await checkSession();
      await setTableVerified(table, rows);
    },
    imageUrl,
    cacheImage: async (url) => {
      if (await images.match(url)) return;
      const response = await fetch(url, { mode: "cors", signal: options.signal });
      if (!isCacheableImageResponse(response, url)) {
        throw new Error(response.ok ? "الاستجابة ليست صورة صالحة" : `تعذر تنزيل الصورة (HTTP ${response.status})`);
      }
      await images.put(url, response);
      if (!(await images.match(url))) throw new Error("تعذر حفظ الصورة");
    },
    cachePage: async (path) => {
      await checkSession();
      try {
        await options.preload(path);
      } catch {
        /* Still fetch & cache HTML and its referenced /assets/ bundles below. */
      }
      const url = new URL(path, window.location.origin);
      const response = await fetch(url, { headers: { Accept: "text/html" }, credentials: "same-origin", signal: options.signal });
      if (!response.ok) throw new Error(`تعذر تنزيل الصفحة (HTTP ${response.status})`);
      if (!response.headers.get("content-type")?.includes("text/html")) throw new Error("تعذر تنزيل الصفحة");
      if (normalizePath(new URL(response.url).pathname) !== normalizePath(path)) {
        throw new Error("تم تحويل الصفحة إلى مسار آخر");
      }
      const html = await response.clone().text();
      await pages.put(url, response);
      if (!(await pages.match(url, { ignoreSearch: true }))) throw new Error("تعذر حفظ الصفحة");
      await cacheHtmlAssets(html, staticAssets, options.signal);
    },
  }, options.signal, options.report);

  await checkSession();

  // Keep user-scoped receipt price snapshot synchronized with database permissions.
  const priceKey = `material-supply-prices:${options.userId}`;
  if (!canViewMaterialPrices(options.can)) {
    await del(priceKey).catch(() => {});
  } else {
    try {
      const priceRows: MaterialSupplyPrice[] = [];
      for (let offset = 0; ; offset += 1000) {
        await checkSession();
        const { data, error } = await supabase
          .rpc("latest_material_supply_prices")
          .range(offset, offset + 999);
        if (error) {
          await del(priceKey).catch(() => {});
          throw error;
        }
        priceRows.push(...(data ?? []));
        if ((data?.length ?? 0) < 1000) break;
      }
      await set(priceKey, priceRows);
    } catch {
      /* Price access denial or transient error never blocks saved core inventory. */
    }
  }

  await touchLastSync();
  if (result.complete) {
    const meta = JSON.stringify({ at: Date.now(), ...result });
    localStorage.setItem(departmentCacheKey("offline-prepared", initialScope), meta);
  }
  return result;
}