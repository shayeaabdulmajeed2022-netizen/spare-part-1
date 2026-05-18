import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Search, Package, AlertCircle } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import { type Material, type Order, imageUrl, listMaterials, listOrders } from "@/lib/parts-db";

export const Route = createFileRoute("/materials-with-orders")({
  head: () => ({ meta: [{ title: "مواد لها طلبات — قطع الغيار" }, { name: "description", content: "عرض المواد المرتبطة بطلبات نشطة." }] }),
  component: Page,
});

function statusColor(s: string) {
  const x = s.toLowerCase();
  if (/مكتمل|complete|تم/.test(x)) return "bg-green-100 text-green-700 border-green-200";
  if (/قيد|pending|جاري/.test(x)) return "bg-yellow-100 text-yellow-700 border-yellow-200";
  if (/ملغى|cancel|فشل/.test(x)) return "bg-red-100 text-red-700 border-red-200";
  return "bg-blue-100 text-blue-700 border-blue-200";
}

function Page() {
  const [materials, setMaterials] = useState<Material[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");

  useEffect(() => {
    Promise.all([listMaterials(), listOrders()]).then(([m, o]) => { setMaterials(m); setOrders(o); setLoading(false); });
  }, []);

  const getOrders = (mn: string) => orders.filter((o) => o.material_number === mn);
  const withOrders = materials.filter((m) => getOrders(m.material_number).length > 0);
  const filtered = withOrders.filter((m) => {
    const s = q.toLowerCase();
    return m.name.toLowerCase().includes(s) || m.material_number.toLowerCase().includes(s) || (m.description?.toLowerCase().includes(s) ?? false);
  });

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-background"><div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent" /></div>;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <AppHeader title="المواد التي لديها طلبات" subtitle="عرض المواد المرتبطة بطلبات نشطة" accent="orange" />
      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="relative mb-6">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث عن المواد..." className="w-full pr-12 pl-4 py-4 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-right" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-6 mb-6">
          <Stat label="مواد لها طلبات" value={withOrders.length} color="text-orange-600" />
          <Stat label="إجمالي الطلبات" value={orders.length} />
          <Stat label="متوسط الطلبات لكل مادة" value={withOrders.length ? Number((orders.length / withOrders.length).toFixed(1)) : 0} color="text-blue-600" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filtered.map((m) => {
            const mo = getOrders(m.material_number);
            return (
              <article key={m.id} className="bg-card rounded-xl shadow-sm border border-border overflow-hidden hover:shadow-lg transition">
                {m.images[0] ? (
                  <div className="h-48 bg-muted flex items-center justify-center p-2 border-b border-border">
                    <img src={imageUrl(m.images[0])} alt={m.name} className="max-w-full max-h-full object-contain rounded-lg" />
                  </div>
                ) : (
                  <div className="h-48 bg-gradient-to-br from-orange-50 to-orange-100 dark:from-orange-950/40 dark:to-orange-900/30 flex items-center justify-center border-b border-border">
                    <Package className="w-12 h-12 text-orange-400 opacity-50" />
                  </div>
                )}
                <div className="p-6">
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex-1">
                      <h3 className="text-lg font-bold mb-1 line-clamp-2">{m.name}</h3>
                      <p className="text-sm text-muted-foreground">رقم المادة: {m.material_number}</p>
                    </div>
                    <span className={`px-3 py-1 rounded-full text-xs font-semibold ${m.quantity > 0 ? "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300" : "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"}`}>{m.quantity}</span>
                  </div>
                  <div className="mb-3">
                    <div className="flex items-center gap-2 mb-2"><div className="w-1.5 h-4 bg-orange-500 rounded-full" /><p className="text-sm font-bold">الطلبات ({mo.length})</p></div>
                    <div className="space-y-2 max-h-48 overflow-y-auto">
                      {mo.slice(0, 3).map((o) => (
                        <div key={o.id} className={`rounded-xl border overflow-hidden ${statusColor(o.order_status)}`}>
                          <div className="flex items-center justify-between px-3 py-2 bg-white/40 dark:bg-card/40"><span className="text-xs font-bold">طلب {o.order_number}</span><span className="px-2 py-0.5 bg-card rounded-full text-xs font-bold">{o.quantity}</span></div>
                          <div className="px-3 py-2 text-xs font-medium">{o.order_status}</div>
                        </div>
                      ))}
                      {mo.length > 3 && <p className="text-xs text-center text-muted-foreground">+{mo.length - 3} طلبات أخرى</p>}
                    </div>
                  </div>
                  {m.location && <p className="text-sm text-muted-foreground"><b>الموقع:</b> {m.location}</p>}
                </div>
              </article>
            );
          })}
        </div>

        {filtered.length === 0 && (
          <div className="text-center py-16"><AlertCircle className="w-16 h-16 text-muted-foreground opacity-30 mx-auto mb-4" /><p className="text-muted-foreground text-lg">لا توجد مواد لديها طلبات</p></div>
        )}
      </main>
    </div>
  );
}

function Stat({ label, value, color = "" }: { label: string; value: number; color?: string }) {
  return <div className="bg-card p-6 rounded-xl shadow-sm border border-border"><p className="text-sm text-muted-foreground mb-1">{label}</p><p className={`text-3xl font-bold ${color}`}>{value}</p></div>;
}
