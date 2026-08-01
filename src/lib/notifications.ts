import { supabase } from "@/integrations/supabase/client";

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

export async function listNotifications(limit = 2000): Promise<AppNotification[]> {
  const { data, error } = await (supabase as any)
    .from("notifications")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as AppNotification[];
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

export function subscribeNotifications(onInsert: (n: AppNotification) => void) {
  const channel = supabase
    .channel("notifications-stream")
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "notifications" },
      (payload) => onInsert(payload.new as AppNotification),
    )
    .subscribe();
  return () => {
    supabase.removeChannel(channel);
  };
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
