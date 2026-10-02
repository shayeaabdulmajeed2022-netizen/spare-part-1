import { createFileRoute, Link, useRouter, type ErrorComponentProps } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Bell, Search, Trash2, Check, Download, FileText, TrendingUp, TrendingDown,
  AlertOctagon, ArrowUpDown, RefreshCw, BellRing, LoaderCircle, WifiOff,
  Package, Hash, Factory,
} from "lucide-react";
import { toast } from "sonner";
import { AppHeader } from "@/components/parts/AppHeader";
import { exportToExcel } from "@/lib/export-excel";
import { PermissionGate } from "@/components/parts/NoAccess";
import {
  AppNotification, NotificationType, TYPE_LABEL, TYPE_COLOR, TYPE_DOT,
  listNotifications, markAllRead, markRead, deleteNotification, deleteAllNotifications,
  subscribeNotifications, showBrowserNotification, requestPushPermission, pushPermission,
  formatDateTime, fetchMaterialMeta, type MaterialMeta,
} from "@/lib/notifications";

export const Route = createFileRoute("/_authenticated/notifications")({
  validateSearch: (s: Record<string, unknown>): { q?: string } =>
    typeof s.q === "string" && s.q ? { q: s.q } : {},

  component: () => (
    <PermissionGate permission="notifications_view">
      <NotificationsPage />
    </PermissionGate>
  ),
  errorComponent: NotificationsRouteError,
  notFoundComponent: NotificationsNotFound,
  head: () => ({
    meta: [
      { title: "مركز الإشعارات | نظام إدارة المخزون" },
      { name: "description", content: "مركز إشعارات المخزون: زيادة ونقص ونفاد الأصناف مع سجل كامل وفلاتر وتصدير." },
      { property: "og:title", content: "مركز الإشعارات | نظام إدارة المخزون" },
      { property: "og:description", content: "إشعارات فورية لتغيّر كميات الأصناف مع سجل تدقيق كامل." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function NotificationsRouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <div className="min-h-screen bg-background">
      <AppHeader title="مركز الإشعارات" subtitle="تعذر فتح الصفحة" accent="indigo" />
      <main className="mx-auto flex max-w-xl flex-col items-center px-4 py-20 text-center">
        <WifiOff className="mb-4 h-12 w-12 text-destructive" />
        <h1 className="text-xl font-bold">تعذر تحميل مركز الإشعارات</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error instanceof Error ? error.message : "حدث خطأ غير متوقع. حاول مرة أخرى."}</p>
        <button
          className="mt-6 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"
          onClick={() => { void router.invalidate(); reset(); }}
        >
          <RefreshCw className="h-4 w-4" /> إعادة المحاولة
        </button>
      </main>
    </div>
  );
}

function NotificationsNotFound() {
  return (
    <div className="min-h-screen bg-background">
      <AppHeader title="مركز الإشعارات" accent="indigo" />
      <main className="p-12 text-center text-muted-foreground">صفحة الإشعارات غير موجودة.</main>
    </div>
  );
}

type Period = "all" | "day" | "week" | "month" | "year";
const PERIODS: { v: Period; label: string }[] = [
  { v: "all", label: "الكل" },
  { v: "day", label: "يومي" },
  { v: "week", label: "أسبوعي" },
  { v: "month", label: "شهري" },
  { v: "year", label: "سنوي" },
];

const ICONS = { increase: TrendingUp, decrease: TrendingDown, out_of_stock: AlertOctagon } as const;

function periodStart(p: Period): number {
  const now = new Date();
  switch (p) {
    case "day": return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    case "week": { const d = new Date(now); d.setDate(d.getDate() - 7); return d.getTime(); }
    case "month": return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    case "year": return new Date(now.getFullYear(), 0, 1).getTime();
    default: return 0;
  }
}

function NotificationsPage() {
  const { q: initialQ } = Route.useSearch();
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [realtimeWarning, setRealtimeWarning] = useState<string | null>(null);
  const [q, setQ] = useState(initialQ ?? "");
  const [type, setType] = useState<"all" | NotificationType>("all");
  const [period, setPeriod] = useState<Period>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [actor, setActor] = useState("");
  const [minBefore, setMinBefore] = useState("");
  const [minAfter, setMinAfter] = useState("");
  const [sortDesc, setSortDesc] = useState(true);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [perm, setPerm] = useState<string>("default");
  const [metas, setMetas] = useState<Record<string, MaterialMeta>>({});

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      setItems(await listNotifications());
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "تعذر الاتصال بقاعدة البيانات";
      setLoadError(message);
      toast.error("تعذر تحميل الإشعارات", { description: message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    setPerm(pushPermission());
    return subscribeNotifications(
      (n) => {
        setItems((prev) => prev.some((item) => item.id === n.id) ? prev : [n, ...prev]);
        showBrowserNotification(n);
      },
      (message) => setRealtimeWarning(message),
    );
  }, []);

  useEffect(() => { setQ(initialQ ?? ""); }, [initialQ]);

  // Enrich notifications with manufacturer number + material image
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

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    const start = periodStart(period);
    const fromTs = from ? new Date(from).getTime() : 0;
    const toTs = to ? new Date(to).getTime() + 86400000 : Infinity;
    const mb = minBefore === "" ? null : Number(minBefore);
    const ma = minAfter === "" ? null : Number(minAfter);
    const rows = items.filter((n) => {
      if (type !== "all" && n.type !== type) return false;
      if (onlyUnread && n.read) return false;
      const ts = new Date(n.created_at).getTime();
      if (ts < start || ts < fromTs || ts > toTs) return false;
      if (actor.trim() && !(n.actor ?? "").toLowerCase().includes(actor.trim().toLowerCase())) return false;
      if (mb !== null && n.quantity_before !== mb) return false;
      if (ma !== null && n.quantity_after !== ma) return false;
      if (term) {
        const hay = `${n.material_name ?? ""} ${n.material_number} ${n.title} ${n.body ?? ""}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
    rows.sort((a, b) => {
      const d = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      return sortDesc ? -d : d;
    });
    return rows;
  }, [items, q, type, period, from, to, actor, minBefore, minAfter, sortDesc, onlyUnread]);

  const stats = useMemo(() => ({
    total: filtered.length,
    inc: filtered.filter((n) => n.type === "increase").length,
    dec: filtered.filter((n) => n.type === "decrease").length,
    out: filtered.filter((n) => n.type === "out_of_stock").length,
    unread: filtered.filter((n) => !n.read).length,
  }), [filtered]);

  const rowsForExport = () => filtered.map((n) => ({
    "النوع": TYPE_LABEL[n.type],
    "اسم الصنف": n.material_name?.trim() || metas[n.material_number]?.name || "",
    "رقم الصنف": n.material_number,
    "الرقم المصنعي": metas[n.material_number]?.manufacturer_number ?? "",
    "الكمية السابقة": n.quantity_before,
    "الكمية الحالية": n.quantity_after,
    "مقدار التغيير": n.change > 0 ? `+${n.change}` : n.change,
    "المستخدم": n.actor ?? "النظام",
    "التاريخ والوقت": formatDateTime(n.created_at),
    "الحالة": n.read ? "مقروء" : "غير مقروء",
    "التفاصيل": n.body ?? "",
  }));

  const doExcel = () => {
    if (!exportToExcel(rowsForExport(), "notifications", "الإشعارات")) toast.error("لا توجد بيانات للتصدير");
  };


  const doPdf = () => {
    const rows = rowsForExport();
    if (!rows.length) { toast.error("لا توجد بيانات للتصدير"); return; }
    const headers = Object.keys(rows[0]);
    const html = `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8">
<title>تقرير الإشعارات</title>
<style>body{font-family:system-ui,'Segoe UI',Tahoma,sans-serif;padding:24px}
h1{font-size:20px;margin:0 0 4px}p{color:#666;font-size:12px;margin:0 0 16px}
table{border-collapse:collapse;width:100%;font-size:11px}
th,td{border:1px solid #ccc;padding:6px;text-align:right}
th{background:#f1f5f9}tr:nth-child(even) td{background:#fafafa}</style></head><body>
<h1>تقرير الإشعارات</h1><p>عدد السجلات: ${rows.length} — ${formatDateTime(new Date().toISOString())}</p>
<table><thead><tr>${headers.map((h) => `<th>${h}</th>`).join("")}</tr></thead>
<tbody>${rows.map((r: any) => `<tr>${headers.map((h) => `<td>${String(r[h] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody>
</table><script>window.onload=()=>window.print()<\/script></body></html>`;
    const w = window.open("", "_blank");
    if (!w) { toast.error("امنع حظر النوافذ المنبثقة للطباعة"); return; }
    w.document.write(html);
    w.document.close();
  };

  const removeOne = async (id: number) => {
    const previous = items;
    setItems((p) => p.filter((x) => x.id !== id));
    try {
      await deleteNotification(id);
      toast.success("تم حذف الإشعار");
    } catch (error: unknown) {
      setItems(previous);
      toast.error(error instanceof Error ? error.message : "تعذر حذف الإشعار");
    }
  };

  const clearAll = async () => {
    if (!confirm("سيتم حذف جميع الإشعارات نهائياً. متابعة؟")) return;
    try { await deleteAllNotifications(); setItems([]); toast.success("تم حذف جميع الإشعارات"); }
    catch (e: any) { toast.error(e.message); }
  };

  const readAll = async () => {
    const previous = items;
    setItems((p) => p.map((x) => ({ ...x, read: true })));
    try { await markAllRead(); }
    catch (error: unknown) {
      setItems(previous);
      toast.error(error instanceof Error ? error.message : "تعذر تحديث الإشعارات");
    }
  };

  const toggleRead = async (n: AppNotification) => {
    setItems((p) => p.map((x) => (x.id === n.id ? { ...x, read: !x.read } : x)));
    try { await markRead([n.id], !n.read); }
    catch (error: unknown) {
      setItems((p) => p.map((x) => (x.id === n.id ? n : x)));
      toast.error(error instanceof Error ? error.message : "تعذر تحديث الإشعار");
    }
  };

  const enablePush = async () => {
    const ok = await requestPushPermission();
    setPerm(ok ? "granted" : "denied");
    toast[ok ? "success" : "error"](ok ? "تم تفعيل إشعارات المتصفح" : "تم رفض إشعارات المتصفح");
  };

  return (
    <div className="min-h-screen bg-background">
      <AppHeader
        title="مركز الإشعارات"
        subtitle="إشعارات فورية لتغيّر كميات الأصناف مع سجل تدقيق كامل"
        accent="indigo"
        actions={[
          { label: "تحديث", icon: RefreshCw, onClick: load },
          { label: "تعليم الكل كمقروء", icon: Check, onClick: readAll },
          { label: "تنزيل Excel", icon: Download, onClick: doExcel, permission: "excel_export" },
          { label: "تصدير PDF", icon: FileText, onClick: doPdf, permission: "excel_export" },
          { label: "حذف كل الإشعارات", icon: Trash2, onClick: clearAll, danger: true },
        ]}
      />

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {realtimeWarning && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            <span>{realtimeWarning} — يمكنك متابعة استخدام الصفحة والتحديث يدوياً.</span>
            <button onClick={() => setRealtimeWarning(null)} aria-label="إغلاق">×</button>
          </div>
        )}
        {perm !== "granted" && perm !== "unsupported" && (
          <button
            onClick={enablePush}
            className="w-full flex items-center justify-center gap-2 p-3 rounded-xl border border-primary/40 bg-primary/5 text-primary text-sm font-semibold hover:bg-primary/10"
          >
            <BellRing className="w-4 h-4" /> تفعيل إشعارات المتصفح (Push)
          </button>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            { label: "إجمالي الإشعارات", v: stats.total, cls: "border-border", onClick: () => setType("all") },
            { label: "غير مقروء", v: stats.unread, cls: "border-primary/40", onClick: () => setOnlyUnread((x) => !x) },
            { label: "زيادة", v: stats.inc, cls: "border-emerald-500/40", onClick: () => setType("increase") },
            { label: "نقص", v: stats.dec, cls: "border-orange-500/40", onClick: () => setType("decrease") },
            { label: "نفاد", v: stats.out, cls: "border-red-500/40", onClick: () => setType("out_of_stock") },
          ].map((s) => (
            <button key={s.label} onClick={s.onClick} className={`text-right bg-card border ${s.cls} rounded-xl p-4 hover:shadow-md transition-shadow`}>
              <div className="text-xs text-muted-foreground">{s.label}</div>
              <div className="text-2xl font-bold mt-1">{s.v}</div>
            </button>
          ))}
        </div>

        <div className="bg-card border border-border rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="بحث بالاسم أو رقم الصنف..."
                className="w-full pr-9 pl-3 py-2.5 rounded-xl bg-background border border-border text-sm"
              />
            </div>
            <select value={type} onChange={(e) => setType(e.target.value as any)} className="px-3 py-2.5 rounded-xl bg-background border border-border text-sm">
              <option value="all">كل الأنواع</option>
              <option value="increase">زيادة الكمية</option>
              <option value="decrease">نقص الكمية</option>
              <option value="out_of_stock">نفاد المخزون</option>
            </select>
            <select value={period} onChange={(e) => setPeriod(e.target.value as Period)} className="px-3 py-2.5 rounded-xl bg-background border border-border text-sm">
              {PERIODS.map((p) => <option key={p.v} value={p.v}>{p.label}</option>)}
            </select>
            <button
              onClick={() => setSortDesc((v) => !v)}
              className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-background border border-border text-sm font-semibold"
            >
              <ArrowUpDown className="w-4 h-4" /> {sortDesc ? "الأحدث أولاً" : "الأقدم أولاً"}
            </button>
          </div>

          <div className="flex flex-wrap gap-3">
            <label className="text-xs text-muted-foreground flex items-center gap-2">
              من
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="px-2 py-2 rounded-lg bg-background border border-border text-sm" />
            </label>
            <label className="text-xs text-muted-foreground flex items-center gap-2">
              إلى
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="px-2 py-2 rounded-lg bg-background border border-border text-sm" />
            </label>
            <input value={actor} onChange={(e) => setActor(e.target.value)} placeholder="المستخدم" className="px-3 py-2 rounded-lg bg-background border border-border text-sm w-32" />
            <input value={minBefore} onChange={(e) => setMinBefore(e.target.value)} type="number" placeholder="الكمية السابقة" className="px-3 py-2 rounded-lg bg-background border border-border text-sm w-36" />
            <input value={minAfter} onChange={(e) => setMinAfter(e.target.value)} type="number" placeholder="الكمية الحالية" className="px-3 py-2 rounded-lg bg-background border border-border text-sm w-36" />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyUnread} onChange={(e) => setOnlyUnread(e.target.checked)} />
              غير المقروءة فقط
            </label>
            <div className="ms-auto flex gap-2">
              <button onClick={doExcel} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:opacity-90">
                <Download className="w-4 h-4" /> Excel
              </button>
              <button onClick={doPdf} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-600 text-white text-sm font-semibold hover:opacity-90">
                <FileText className="w-4 h-4" /> PDF
              </button>
            </div>
          </div>
        </div>

        <div className="bg-card border border-border rounded-2xl overflow-hidden">
          {loading ? (
            <div className="flex min-h-52 flex-col items-center justify-center gap-3 p-10 text-center text-muted-foreground" role="status">
              <LoaderCircle className="h-8 w-8 animate-spin text-primary" />
              <span>جاري تحميل الإشعارات...</span>
            </div>
          ) : loadError ? (
            <div className="flex min-h-52 flex-col items-center justify-center p-10 text-center">
              <WifiOff className="mb-3 h-10 w-10 text-destructive" />
              <p className="font-semibold">تعذر الاتصال بقاعدة البيانات أو الخادم</p>
              <p className="mt-1 max-w-lg text-sm text-muted-foreground">{loadError}</p>
              <button onClick={load} className="mt-5 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
                <RefreshCw className="h-4 w-4" /> إعادة المحاولة
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-12 text-center">
              <Bell className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
              <p className="text-muted-foreground">{items.length === 0 ? "لا توجد إشعارات حالياً." : "لا توجد إشعارات مطابقة للفلاتر الحالية."}</p>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {filtered.map((n) => {
                const Icon = ICONS[n.type];
                const meta = metas[n.material_number];
                return (
                  <li key={n.id} className={`flex gap-3 p-4 hover:bg-muted/40 transition-colors ${n.read ? "" : "bg-primary/5"}`}>
                    <div className="relative shrink-0">
                      <div className="w-16 h-16 rounded-xl overflow-hidden border border-border bg-muted flex items-center justify-center">
                        {meta?.image ? (
                          <img src={meta.image} alt={n.material_name ?? n.material_number} loading="lazy" className="w-full h-full object-cover" />
                        ) : (
                          <Package className="w-6 h-6 text-muted-foreground" />
                        )}
                      </div>
                      <div className={`absolute -bottom-1 -left-1 w-7 h-7 rounded-full ring-2 ring-card flex items-center justify-center ${TYPE_DOT[n.type]}`}>
                        <Icon className="w-3.5 h-3.5 text-white" />
                      </div>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${TYPE_COLOR[n.type]}`}>{TYPE_LABEL[n.type]}</span>
                        <Link to="/" search={{ q: n.material_number } as never} className="font-bold text-sm hover:underline">
                          {n.material_name?.trim() || meta?.name || n.material_number}
                        </Link>
                        {!n.read && <span className="w-2 h-2 rounded-full bg-primary" />}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1.5">
                        <span className="inline-flex items-center gap-1 rounded-lg border border-border bg-muted/60 px-2 py-0.5 text-[11px]">
                          <Hash className="w-3 h-3 text-muted-foreground" />
                          <span className="font-mono text-foreground" dir="ltr">{n.material_number}</span>
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] text-indigo-600 dark:text-indigo-400">
                          <Factory className="w-3 h-3" />
                          <span className="opacity-80">الرقم المصنعي:</span>
                          <span className="font-mono font-bold" dir="ltr">{meta?.manufacturer_number || "—"}</span>
                        </span>
                      </div>
                      <p className="text-sm text-muted-foreground mt-1.5">{n.body}</p>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-[11px] text-muted-foreground">
                        <span>السابقة: <b className="text-foreground">{n.quantity_before}</b></span>
                        <span>الحالية: <b className="text-foreground">{n.quantity_after}</b></span>
                        <span>التغيير: <b className={n.change > 0 ? "text-emerald-600" : "text-orange-600"} dir="ltr">{n.change > 0 ? `+${n.change}` : n.change}</b></span>
                        <span>المستخدم: <b className="text-foreground">{n.actor ?? "النظام"}</b></span>
                        <span dir="ltr">{formatDateTime(n.created_at)}</span>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2">
                      <button onClick={() => toggleRead(n)} className="p-1.5 rounded-lg hover:bg-muted" title="مقروء/غير مقروء">
                        <Check className={`w-4 h-4 ${n.read ? "text-muted-foreground" : "text-primary"}`} />
                      </button>
                      <button onClick={() => removeOne(n.id)} className="p-1.5 rounded-lg hover:bg-muted" title="حذف">
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </main>
    </div>
  );
}
