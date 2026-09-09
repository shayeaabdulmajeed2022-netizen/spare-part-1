import { supabase } from "@/integrations/supabase/client";
import { imageUrl } from "@/lib/parts-db";
import { getTable, isOffline, setTable } from "@/lib/local-db";

export interface MaterialMeta {
  material_number: string;
  name: string | null;
  manufacturer_number: string | null;
  image: string | null;
}

function metaFromRow(row: any): MaterialMeta {
  let images: unknown = row.images;
  if (typeof images === "string") {
    try { images = JSON.parse(images); } catch { images = []; }
  }
  const first = Array.isArray(images) && images.length ? String(images[0]) : null;
  return {
    material_number: row.material_number,
    name: row.name ?? null,
    manufacturer_number: row.manufacturer_number ?? null,
    image: first ? imageUrl(first) : null,
  };
}

async function metaFromLocal(numbers: string[]): Promise<Record<string, MaterialMeta>> {
  const out: Record<string, MaterialMeta> = {};
  const rows = (await getTable<any>("materials")) ?? [];
  const wanted = new Set(numbers);
  for (const row of rows) {
    if (wanted.has(row.material_number)) out[row.material_number] = metaFromRow(row);
  }
  return out;
}

/** Fetch manufacturer number + first image for a set of material numbers (offline-first). */
export async function fetchMaterialMeta(numbers: string[]): Promise<Record<string, MaterialMeta>> {
  const unique = Array.from(new Set(numbers.filter(Boolean)));
  if (!unique.length) return {};
  if (isOffline()) return metaFromLocal(unique);
  const out: Record<string, MaterialMeta> = {};
  const chunkSize = 200;
  try {
    for (let i = 0; i < unique.length; i += chunkSize) {
      const chunk = unique.slice(i, i + chunkSize);
      const { data, error } = await (supabase as any)
        .from("materials")
        .select("material_number,name,manufacturer_number,images")
        .in("material_number", chunk);
      if (error) throw error;
      for (const row of data ?? []) out[row.material_number] = metaFromRow(row);
    }
  } catch {
    return metaFromLocal(unique);
  }
  return out;
}

export type NotificationType = "increase" | "decrease" | "out_of_stock";

export interface AppNotification {
  id: number;
  type: NotificationType;
  material_id: number | null;
  material_number: string;
  material_name: string | null;
  quantity_before: number;
  quantity_after: number;
  change: number;
  title: string;
  body: string | null;
  actor: string | null;
  read: boolean;
  created_at: string;
}

function isNotificationType(value: unknown): value is NotificationType {
  return value === "increase" || value === "decrease" || value === "out_of_stock";
}

function isAppNotification(value: unknown): value is AppNotification {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "number" &&
    isNotificationType(row.type) &&
    typeof row.material_number === "string" &&
    typeof row.quantity_before === "number" &&
    typeof row.quantity_after === "number" &&
    typeof row.change === "number" &&
    typeof row.title === "string" &&
    typeof row.read === "boolean" &&
    typeof row.created_at === "string"
  );
}

export const TYPE_LABEL: Record<NotificationType, string> = {
  increase: "زيادة كمية",
  decrease: "نقص كمية",
  out_of_stock: "نفاد المخزون",
};

export const TYPE_COLOR: Record<NotificationType, string> = {
  increase: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
  decrease: "text-orange-600 dark:text-orange-400 bg-orange-500/10 border-orange-500/30",
  out_of_stock: "text-red-600 dark:text-red-400 bg-red-500/10 border-red-500/30",
};

export const TYPE_DOT: Record<NotificationType, string> = {
  increase: "bg-emerald-500",
  decrease: "bg-orange-500",
  out_of_stock: "bg-red-500",
};

/** الإشعارات المهمة تُخزَّن محلياً وتُعرض بدون إنترنت. */
export async function listNotifications(limit = 2000): Promise<AppNotification[]> {
  if (isOffline()) {
    const cached = await getTable<AppNotification>("notifications");
    return (cached ?? []).slice(0, limit);
  }
  try {
    const { data, error } = await (supabase as any)
      .from("notifications")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("استجابة الإشعارات غير صالحة");
    const rows = data.filter(isAppNotification);
    await setTable("notifications", rows.slice(0, 500));
    return rows;
  } catch (err) {
    const cached = await getTable<AppNotification>("notifications");
    if (cached?.length) return cached.slice(0, limit);
    throw err;
  }
}

export async function countUnread(): Promise<number> {
  const { count, error } = await (supabase as any)
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("read", false);
  if (error) throw error;
  return count ?? 0;
}

export async function markRead(ids: number[], read = true) {
  if (!ids.length) return;
  const { error } = await (supabase as any).from("notifications").update({ read }).in("id", ids);
  if (error) throw error;
}

export async function markAllRead() {
  const { error } = await (supabase as any).from("notifications").update({ read: true }).eq("read", false);
  if (error) throw error;
}

export async function deleteNotification(id: number) {
  const { error } = await (supabase as any).from("notifications").delete().eq("id", id);
  if (error) throw error;
}

export async function deleteAllNotifications() {
  const { error } = await (supabase as any).from("notifications").delete().gt("id", 0);
  if (error) throw error;
}

export function subscribeNotifications(
  onInsert: (n: AppNotification) => void,
  onError?: (message: string) => void,
) {
  // Each mounted consumer needs its own channel. Reusing a subscribed channel
  // name makes the realtime client throw when another callback is registered.
  const channelName = `notifications-stream-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  try {
    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications" },
        (payload) => {
          if (isAppNotification(payload.new)) onInsert(payload.new);
        },
      )
      .subscribe((status) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          onError?.("تعذر الاتصال بخدمة الإشعارات الفورية");
        }
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  } catch (error) {
    onError?.(error instanceof Error ? error.message : "تعذر تشغيل الإشعارات الفورية");
    return () => {};
  }
}

/* ---------- Browser push notifications ---------- */

export function pushPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export async function requestPushPermission(): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  const res = await Notification.requestPermission();
  return res === "granted";
}

export function showBrowserNotification(n: AppNotification) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission !== "granted") return;
  try {
    const notif = new Notification(n.title, {
      body: n.body ?? "",
      tag: `mat-${n.id}`,
      icon: "/favicon.ico",
    });
    notif.onclick = () => {
      window.focus();
      window.location.href = `/notifications?q=${encodeURIComponent(n.material_number)}`;
    };
  } catch {
    /* ignore */
  }
}

export function formatDateTime(iso: string) {
  const d = new Date(iso);
  const p = (v: number) => String(v).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function relativeTime(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "الآن";
  if (m < 60) return `قبل ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h < 24) return `قبل ${h} ساعة`;
  const d = Math.floor(h / 24);
  if (d < 30) return `قبل ${d} يوم`;
  return formatDateTime(iso);
}
