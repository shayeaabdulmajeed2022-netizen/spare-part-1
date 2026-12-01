import { supabase } from "@/integrations/supabase/client";
import { setTableVerified } from "./local-db";
import { imageUrl } from "./parts-db";
import { requireOfflineWorker } from "./pwa";
import { getQueue, flushQueue } from "./offline-queue";
import { offlinePlan, runOfflinePreparation, type OfflinePath, type OfflineRow, type PreparationProgress } from "./offline-preparation";
import type { PermissionKey } from "./permissions";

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
  if (!localStorage.getItem(`auth-cache:${options.userId}`)) throw new Error("تعذر حفظ بيانات الدخول والصلاحيات؛ أعد تسجيل الدخول");
  const checkSession = async () => {
    if (options.signal.aborted) throw new Error("تم إيقاف التحميل");
    const { data } = await supabase.auth.getSession();
    if (data.session?.user.id !== options.userId) throw new Error("تغير حساب المستخدم؛ أعد بدء التحميل");
    if (getQueue().length) throw new Error("ظهرت عمليات معلقة؛ أعد التحميل بعد مزامنتها");
  };
  const images = await caches.open("material-images");
  const pages = await caches.open(`workbox-runtime-${registration.scope}`);
  const result = await runOfflinePreparation(offlinePlan(options.can), {
    read: async (table) => {
      const rows: OfflineRow[] = [];
      for (let start = 0; ; start += 1000) {
        await checkSession();
        const { data, error } = await supabase.from(table as "materials").select("*").order("id").range(start, start + 999).abortSignal(options.signal);
        if (error) throw new Error(error.message);
        rows.push(...(data ?? []) as unknown as OfflineRow[]);
        if ((data?.length ?? 0) < 1000) break;
      }
      return rows;
    },
    save: async (table, rows) => { await checkSession(); await setTableVerified(table, rows); },
    imageUrl,
    cacheImage: async (url) => {
      if (await images.match(url)) return;
      const response = await fetch(url, { mode: "cors", signal: options.signal });
      if (!response.ok || !response.headers.get("content-type")?.startsWith("image/")) throw new Error("تعذر تنزيل الصورة");
      await images.put(url, response);
      if (!(await images.match(url))) throw new Error("تعذر حفظ الصورة");
    },
    cachePage: async (path) => {
      await checkSession(); await options.preload(path);
      const url = new URL(path, window.location.origin);
      const response = await fetch(url, { headers: { Accept: "text/html" }, credentials: "same-origin", signal: options.signal });
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html") || new URL(response.url).pathname !== path) throw new Error("تعذر تنزيل الصفحة");
      await pages.put(url, response);
      if (!(await pages.match(url))) throw new Error("تعذر حفظ الصفحة");
    },
  }, options.signal, options.report);
  await checkSession();
  if (result.complete) {
    localStorage.setItem(`offline-prepared:${options.userId}`, JSON.stringify({ at: Date.now(), ...result }));
  }
  return result;
}