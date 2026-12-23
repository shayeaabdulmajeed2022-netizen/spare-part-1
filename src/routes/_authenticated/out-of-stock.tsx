import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Search, AlertTriangle, Package, Clock, CheckCircle2, Download } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import { mutateOrQueue } from "@/lib/offline-queue";
import { cachedRead, type Indent, type Material, imageUrl, listHistoryMovements, listIndents, listMaterials } from "@/lib/parts-db";
import { exportToExcel } from "@/lib/export-excel";
import { toast } from "sonner";
import { PermissionGate } from "@/components/parts/NoAccess";
import { OrdersTab, type LocalOrderRef, type MaterialOrder } from "@/components/parts/OrdersTab";
import { supabase } from "@/lib/department-client";
import { useAuth } from "@/lib/auth-context";
import { ShoppingCart } from "lucide-react";

export const Route = createFileRoute("/_authenticated/out-of-stock")({
  head: () => ({
    meta: [
      { title: "أصناف منتهية — قطع الغيار" },
      { name: "description", content: "قائمة المواد التي انتهت كميتها مع حالة الإندنت المرتبط بكل صنف." },
      { property: "og:title", content: "أصناف منتهية — قطع الغيار" },
      { property: "og:description", content: "قائمة المواد التي انتهت كميتها مع حالة الإندنت المرتبط بكل صنف." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <PermissionGate permission="expired_items_view">
      <OutOfStockPage />
    </PermissionGate>
  ),
});

const OPEN_STATUSES = ["pending", "open", "in progress", "processing", "ordered", "قيد التنفيذ", "مفتوح", "جديد", "بانتظار"];

function isOpenStatus(s?: string | null) {
  if (!s) return true; // no status = treat as open/unknown
  const v = s.toLowerCase().trim();
  return OPEN_STATUSES.some((o) => v.includes(o.toLowerCase()));
}

function OutOfStockPage() {
  const [materials, setMaterials] = useState<Material[]>([]);
  const [indents, setIndents] = useState<Indent[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "open" | "none">("all");
  const [tab, setTab] = useState<"items" | "one" | "orders">("items");
  const [orders, setOrders] = useState<MaterialOrder[]>([]);
  const [localOrders, setLocalOrders] = useState<LocalOrderRef[]>([]);
  const [lastOut, setLastOut] = useState<Map<string, string>>(new Map());
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const { profile, can } = useAuth();
  const canLocalOrders = can("local_orders_view");
  const userName = profile?.full_name || profile?.username || "";

  async function loadOrders() {
    try {
      const rows = await cachedRead<MaterialOrder>("material_orders", async () => {
        const { data, error } = await supabase.from("material_orders").select("*").order("created_at", { ascending: false });
        if (error) throw error;
        return (data ?? []) as MaterialOrder[];
      });
      setOrders(rows);
    } catch {}
  }
  useEffect(() => { loadOrders(); }, []);
  useEffect(() => {
    if (!canLocalOrders) {
      setLocalOrders([]);
      return;
    }
    let active = true;
    (async () => {
      try {
        const rows = await cachedRead<LocalOrderRef>("local_orders", async () => {
          const all: LocalOrderRef[] = [];
          for (let from = 0; ; from += 1000) {
            const { data, error } = await (supabase as unknown as {
              from: (table: string) => {
                select: (cols: string) => {
                  order: (col: string, opts: { ascending: boolean }) => {
                    range: (from: number, to: number) => Promise<{ data: LocalOrderRef[] | null; error: Error | null }>;
                  };
                };
              };
            })
              .from("local_orders")
              .select("*")
              .order("id", { ascending: false })
              .range(from, from + 999);
            if (error) throw error;
            all.push(...(data ?? []));
            if (!data || data.length < 1000) break;
          }
          return all;
        });
        if (active) setLocalOrders(rows);
      } catch {
        if (active) setLocalOrders([]);
      }
    })();
    return () => {
      active = false;
    };
  }, [canLocalOrders]);
  const orderedNos = useMemo(() => new Set(orders.map((o) => o.material_number.trim())), [orders]);

  async function addToOrders(m: Material) {
    const no = m.material_number.trim();
    if (orderedNos.has(no)) { toast.info("هذا الصنف موجود بالفعل في الطلبات"); return; }
    const { error } = await mutateOrQueue({ table: "material_orders", op: "insert", values: { material_number: no, requested_qty: 1, added_by: userName, status: "not_ordered", created_at: new Date().toISOString() } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }));
    if (error) {
      if (error.code === "23505") toast.info("هذا الصنف موجود بالفعل في الطلبات");
      else toast.error("فشلت الإضافة: " + error.message);
    } else toast.success("أُضيف إلى الطلبات");
    loadOrders();
  }

  useEffect(() => {
    (async () => {
      try {
        const [m, i] = await Promise.all([listMaterials(), listIndents()]);
        setMaterials(m);
        setIndents(i);
        try {
          const h = await listHistoryMovements();
          const map = new Map<string, string>();
          for (const r of h) {
            if (r.quantity >= 0) continue;
            const k = String(r.material_number).trim();
            const cur = map.get(k);
            if (!cur || r.posting_date > cur) map.set(k, r.posting_date);
          }
          setLastOut(map);
        } catch { /* history optional */ }
      } catch (e: any) {
        toast.error("فشل التحميل: " + e.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const getIndents = (mn: string) =>
    indents.filter((i) => i.code === mn || (i.name_of_materials?.toLowerCase().includes(mn.toLowerCase()) ?? false));

  const qtyTarget = tab === "one" ? 1 : 0;
  const zero = useMemo(() => materials.filter((m) => (m.quantity ?? 0) === qtyTarget), [materials, qtyTarget]);
  const zeroCount = useMemo(() => materials.filter((m) => (m.quantity ?? 0) === 0).length, [materials]);
  const oneCount = useMemo(() => materials.filter((m) => (m.quantity ?? 0) === 1).length, [materials]);
  const filtered = zero.filter((m) => {
    const s = q.toLowerCase();
    const matchSearch = !s || m.name.toLowerCase().includes(s) || m.material_number.toLowerCase().includes(s);
    if (!matchSearch) return false;
    if (filter === "all") return true;
    const hasOpen = getIndents(m.material_number).some((i) => isOpenStatus(i.status));
    return filter === "open" ? hasOpen : !hasOpen;
  }).sort((a, b) => {
    const da = lastOut.get(a.material_number.trim()) ?? "";
    const db = lastOut.get(b.material_number.trim()) ?? "";
    if (!da && !db) return 0;
    if (!da) return 1;
    if (!db) return -1;
    return sortDir === "desc" ? db.localeCompare(da) : da.localeCompare(db);
  });

  const withOpen = useMemo(
    () => zero.filter((m) => getIndents(m.material_number).some((i) => isOpenStatus(i.status))).length,
    [zero, indents],
  );

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent" />
    </div>;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <AppHeader
        title="أصناف منتهية"
        subtitle="المواد التي انتهت كميتها مع حالة الطلبات المرتبطة"
        accent="orange"
        actions={[
          {
            label:
              filter === "open"
                ? "تنزيل (لها طلب مفتوح)"
                : filter === "none"
                ? "تنزيل (بدون طلب)"
                : "تنزيل (كل المنتهية)",
            icon: Download,
            highlight: true,
            onClick: () => {
              const rows = filtered.map((m) => {
                const mi = getIndents(m.material_number);
                const openOnes = mi.filter((i) => isOpenStatus(i.status));
                return {
                  "رقم المادة": m.material_number,
                  "الاسم": m.name,
                  "الكمية": m.quantity ?? 0,
                  "الموقع": m.location ?? "",
                  "رقم الصانع": m.manufacturer_number ?? "",
                  "حالة الطلب": openOnes.length > 0 ? "طلب مفتوح" : mi.length > 0 ? "الطلبات مغلقة" : "بدون طلب",
                  "عدد الطلبات المفتوحة": openOnes.length,
                  "أرقام الإندنت": mi.map((i) => i.indent_no).join(", "),
                };
              });
              const name = (tab === "one" ? "كمية-واحد-" : "") + (filter === "open" ? "منتهية-طلب-مفتوح" : filter === "none" ? "منتهية-بدون-طلب" : "منتهية");
              if (!exportToExcel(rows, name)) toast.error("لا توجد بيانات");
              else toast.success(`تم تصدير ${rows.length} صنف`);
            },
          },
        ]}
      />

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="mb-5 flex gap-2 border-b border-border">
          {([["items", `أصناف منتهية (${zeroCount})`], ["one", `كميتها واحد (${oneCount})`], ["orders", `الطلبات (${orders.length})`]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === k ? "border-primary text-primary" : "border-transparent text-muted-foreground"}`}>{l}</button>
          ))}
        </div>
        {tab === "orders" ? (
          <OrdersTab orders={orders} materials={materials} indents={indents} localOrders={localOrders} user={userName} onChange={loadOrders} />
        ) : (<>
        <div className="relative mb-4">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input
            type="text"
            placeholder="ابحث عن صنف..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-full pr-12 pl-4 py-3 sm:py-4 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-right"
          />
        </div>

        <div className="grid grid-cols-3 gap-3 sm:gap-6 mb-6">
          <Stat label={tab === "one" ? "كميتها واحد" : "المنتهية"} value={zero.length} color="text-destructive" active={filter === "all"} onClick={() => setFilter("all")} />
          <Stat label="لها طلب مفتوح" value={withOpen} color="text-warning" active={filter === "open"} onClick={() => setFilter("open")} />
          <Stat label="بدون طلب" value={zero.length - withOpen} color="text-muted-foreground" active={filter === "none"} onClick={() => setFilter("none")} />
        </div>

        <div className="flex justify-end mb-3">
          <select value={sortDir} onChange={(e) => setSortDir(e.target.value as "desc" | "asc")} className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
            <option value="desc">تاريخ السحب: الأحدث أولاً</option>
            <option value="asc">تاريخ السحب: الأقدم أولاً</option>
          </select>
        </div>
        {filtered.length === 0 ? (
          <div className="bg-card border border-border rounded-xl p-12 text-center">
            <CheckCircle2 className="w-12 h-12 mx-auto text-success mb-2" />
            <p className="text-muted-foreground">{tab === "one" ? "لا توجد أصناف كميتها واحد" : "لا توجد أصناف منتهية"}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {filtered.map((m) => {
              const mi = getIndents(m.material_number);
              const openOnes = mi.filter((i) => isOpenStatus(i.status));
              const hasOpen = openOnes.length > 0;
              return (
                <article key={m.id} className="bg-card rounded-xl shadow-sm border border-border overflow-hidden hover:shadow-lg transition">
                  <div className="relative h-40 bg-gradient-to-br from-destructive/10 to-warning/10 flex items-center justify-center border-b border-border">
                    {m.images.length > 0 ? (
                      <img src={imageUrl(m.images[0])} alt={m.name} className="max-w-full max-h-full object-contain p-2" loading="lazy" />
                    ) : (
                      <Package className="w-12 h-12 text-muted-foreground opacity-40" />
                    )}
                    <span className="absolute top-2 right-2 px-2 py-1 rounded-full text-[10px] font-bold bg-destructive text-destructive-foreground shadow">{tab === "one" ? "كمية 1" : "منتهية"}</span>
                  </div>
                  <div className="p-4 sm:p-5">
                    <h3 className="text-base font-bold line-clamp-2">{m.name}</h3>
                    <p className="text-xs text-muted-foreground mt-1">رقم: {m.material_number}</p>
                    <p className="text-xs mt-1 flex items-center gap-1 font-semibold text-foreground/80">
                      <Clock className="w-3.5 h-3.5" /> آخر سحب: {lastOut.get(m.material_number.trim()) ?? "غير مسجل في HISTORY"}
                    </p>

                    <div className={`mt-3 rounded-xl p-3 border ${hasOpen ? "bg-warning/10 border-warning/35" : "bg-muted/40 border-border"}`}>
                      <div className="flex items-center gap-2 mb-1">
                        {hasOpen ? <Clock className="w-4 h-4 text-warning" /> : <AlertTriangle className="w-4 h-4 text-muted-foreground" />}
                        <p className={`text-xs font-bold ${hasOpen ? "text-warning" : "text-muted-foreground"}`}>
                          {hasOpen ? `يوجد طلب قيد التنفيذ (${openOnes.length})` : mi.length > 0 ? "الطلبات مغلقة" : "لا يوجد إندنت مرتبط"}
                        </p>
                      </div>
                      {mi.length > 0 && (
                        <div className="space-y-1 mt-2">
                          {mi.slice(0, 3).map((i, idx) => (
                            <div key={idx} className="text-[11px] flex justify-between gap-2 bg-card/60 rounded px-2 py-1">
                              <span className="font-semibold text-foreground/80">INDENT {i.indent_no}</span>
                              {i.status && <span className="text-muted-foreground truncate">{i.status}</span>}
                            </div>
                          ))}
                          {mi.length > 3 && <p className="text-[10px] text-muted-foreground text-center">+{mi.length - 3} أخرى</p>}
                        </div>
                      )}
                    </div>
                    {orderedNos.has(m.material_number.trim()) ? (
                      <button onClick={() => { toast.info("هذا الصنف موجود بالفعل في الطلبات"); setTab("orders"); }} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-success/40 bg-success/10 px-3 py-2 text-sm font-semibold text-success">
                        <CheckCircle2 className="h-4 w-4" /> موجود في الطلبات
                      </button>
                    ) : (
                      <button onClick={() => addToOrders(m)} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90">
                        <ShoppingCart className="h-4 w-4" /> إضافة إلى الطلبات
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        </>)}
      </main>
    </div>
  );
}

function Stat({ label, value, color = "text-foreground", active, onClick }: { label: string; value: number; color?: string; active?: boolean; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`bg-card border rounded-xl p-3 sm:p-4 text-center shadow-sm transition hover:shadow-md hover:-translate-y-0.5 ${active ? "border-primary ring-2 ring-primary/30" : "border-border"}`}
    >
      <p className={`text-2xl sm:text-3xl font-bold ${color}`}>{value}</p>
      <p className="text-xs sm:text-sm text-muted-foreground mt-1">{label}</p>
    </button>
  );
}
