import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Bell, Check, Trash2, TrendingUp, TrendingDown, AlertOctagon, BellRing, Package, Factory } from "lucide-react";
import { toast } from "sonner";
import {
  AppNotification,
  MaterialMeta,
  TYPE_DOT,
  listNotifications,
  fetchMaterialMeta,
  markAllRead,
  markRead,
  deleteNotification,
  subscribeNotifications,
  showBrowserNotification,
  requestPushPermission,
  pushPermission,
  relativeTime,
} from "@/lib/notifications";

const ICONS = {
  increase: TrendingUp,
  decrease: TrendingDown,
  out_of_stock: AlertOctagon,
} as const;

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [perm, setPerm] = useState<string>("default");
  const [metas, setMetas] = useState<Record<string, MaterialMeta>>({});
  const ref = useRef<HTMLDivElement>(null);

  const unread = items.filter((n) => !n.read).length;

  useEffect(() => {
    listNotifications(60).then(setItems).catch(() => {});
    setPerm(pushPermission());
    const unsub = subscribeNotifications((n) => {
      setItems((prev) => [n, ...prev].slice(0, 60));
      showBrowserNotification(n);
      toast(n.title, { description: n.body ?? undefined });
    });
    return unsub;
  }, []);

  useEffect(() => {
    const missing = items.map((n) => n.material_number).filter((mn) => mn && !(mn in metas));
    if (!missing.length) return;
    let cancelled = false;
    fetchMaterialMeta(missing)
      .then((map) => {
        if (cancelled) return;
        setMetas((prev) => {
          const next = { ...prev };
          for (const mn of new Set(missing)) {
            next[mn] = map[mn] ?? { material_number: mn, name: null, manufacturer_number: null, image: null };
          }
          return next;
        });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [items, metas]);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const toggleRead = async (n: AppNotification) => {
    setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: !x.read } : x)));
    await markRead([n.id], !n.read).catch(() => {});
  };

  const removeOne = async (id: number) => {
    setItems((prev) => prev.filter((x) => x.id !== id));
    await deleteNotification(id).catch(() => {});
  };

  const allRead = async () => {
    setItems((prev) => prev.map((x) => ({ ...x, read: true })));
    await markAllRead().catch(() => {});
  };

  const enablePush = async () => {
    const ok = await requestPushPermission();
    setPerm(ok ? "granted" : "denied");
    toast[ok ? "success" : "error"](ok ? "تم تفعيل إشعارات المتصفح" : "تم رفض إشعارات المتصفح");
  };

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="relative p-2.5 rounded-xl bg-muted hover:bg-muted/70 transition-colors"
        aria-label="الإشعارات"
      >
        <Bell className="w-5 h-5 text-foreground" />
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-red-500 text-white text-[11px] font-bold flex items-center justify-center shadow">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 mt-2 w-[22rem] sm:w-96 max-h-[70vh] flex flex-col bg-card border border-border rounded-2xl shadow-2xl overflow-hidden z-50">
            <div className="flex items-center justify-between px-4 py-3 bg-muted/60 border-b border-border">
              <span className="font-bold text-sm">الإشعارات {unread > 0 && `(${unread})`}</span>
              <div className="flex items-center gap-1">
                {perm !== "granted" && perm !== "unsupported" && (
                  <button onClick={enablePush} className="p-1.5 rounded-lg hover:bg-muted" title="تفعيل إشعارات المتصفح">
                    <BellRing className="w-4 h-4 text-primary" />
                  </button>
                )}
                <button onClick={allRead} className="p-1.5 rounded-lg hover:bg-muted" title="تعليم الكل كمقروء">
                  <Check className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto flex-1 divide-y divide-border">
              {items.length === 0 && (
                <div className="p-8 text-center text-sm text-muted-foreground">لا توجد إشعارات</div>
              )}
              {items.map((n) => {
                const Icon = ICONS[n.type];
                const meta = metas[n.material_number];
                return (
                  <div
                    key={n.id}
                    className={`flex gap-3 px-3 py-3 hover:bg-muted/50 transition-colors ${n.read ? "" : "bg-primary/5"}`}
                  >
                    <div className="relative shrink-0">
                      <div className="w-12 h-12 rounded-lg overflow-hidden border border-border bg-muted flex items-center justify-center">
                        {meta?.image ? (
                          <img src={meta.image} alt={n.material_name ?? n.material_number} loading="lazy" className="w-full h-full object-cover" />
                        ) : (
                          <Package className="w-5 h-5 text-muted-foreground" />
                        )}
                      </div>
                      <div className={`absolute -bottom-1 -left-1 w-5 h-5 rounded-full ring-2 ring-card flex items-center justify-center ${TYPE_DOT[n.type]}`}>
                        <Icon className="w-3 h-3 text-white" />
                      </div>
                    </div>
                    <Link
                      to="/notifications"
                      search={{ q: n.material_number }}
                      onClick={() => { setOpen(false); if (!n.read) toggleRead(n); }}
                      className="flex-1 min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-sm truncate">{n.material_name?.trim() || meta?.name || n.title}</p>
                        <span className="text-[10px] text-muted-foreground shrink-0">{relativeTime(n.created_at)}</span>
                      </div>
                        <span className="text-[10px] text-muted-foreground shrink-0">{relativeTime(n.created_at)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1">
                        <span className="font-mono text-[10px] rounded border border-border bg-muted/60 px-1.5 py-0.5" dir="ltr">{n.material_number}</span>
                        {meta?.manufacturer_number && (
                          <span className="inline-flex items-center gap-1 rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] text-indigo-600 dark:text-indigo-400">
                            <Factory className="w-2.5 h-2.5" />
                            <span className="font-mono font-bold" dir="ltr">{meta.manufacturer_number}</span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">{n.body}</p>
                    </Link>

                    <div className="flex flex-col gap-1">
                      <button onClick={() => toggleRead(n)} className="p-1 rounded hover:bg-muted" title="مقروء/غير مقروء">
                        <Check className={`w-3.5 h-3.5 ${n.read ? "text-muted-foreground" : "text-primary"}`} />
                      </button>
                      <button onClick={() => removeOne(n.id)} className="p-1 rounded hover:bg-muted" title="حذف">
                        <Trash2 className="w-3.5 h-3.5 text-destructive" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <Link
              to="/notifications"
              onClick={() => setOpen(false)}
              className="block text-center py-3 text-sm font-semibold text-primary hover:bg-muted border-t border-border"
            >
              عرض كل الإشعارات
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
