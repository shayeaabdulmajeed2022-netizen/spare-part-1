import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import * as XLSX from "xlsx";
import { Search, Upload, FileSpreadsheet } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import { ProgressOverlay } from "@/components/parts/ProgressOverlay";
import { supabase } from "@/integrations/supabase/client";
import { type Order, listOrders, listMaterials } from "@/lib/parts-db";
import { toast } from "sonner";

export const Route = createFileRoute("/orders")({
  head: () => ({ meta: [{ title: "الطلبات — قطع الغيار" }, { name: "description", content: "إدارة وتتبع طلبات المواد." }] }),
  component: OrdersPage,
});

function statusColor(s: string) {
  const x = s.toLowerCase();
  if (x.includes("مكتمل") || x.includes("complete") || x.includes("تم")) return "bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300";
  if (x.includes("قيد") || x.includes("pending") || x.includes("جاري")) return "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/40 dark:text-yellow-300";
  if (x.includes("ملغى") || x.includes("cancel") || x.includes("فشل")) return "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300";
  return "bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300";
}

function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ label: string; current: number; total: number } | null>(null);

  async function refresh() {
    const [o, m] = await Promise.all([listOrders(), listMaterials()]);
    setOrders(o);
    setNames(Object.fromEntries(m.map((x) => [x.material_number, x.name])));
    setLoading(false);
  }
  useEffect(() => { refresh(); }, []);

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; if (!file) return;
    setBusy(true);
    try {
      const wb = XLSX.read(await file.arrayBuffer());
      const rows = XLSX.utils.sheet_to_json<any>(wb.Sheets[wb.SheetNames[0]]);
      const parsed = rows.map((r) => ({
        material_number: String(r.material_number || r["رقم المادة"] || r["الكود"] || "").trim(),
        order_number: String(r.order_number || r["رقم الطلب"] || "").trim(),
        order_status: String(r.order_status || r["حالة الطلب"] || r["الحالة"] || "").trim(),
        quantity: Number(r.quantity || r["الكمية"] || 0) || 0,
      })).filter((o) => o.material_number && o.order_number && o.order_status);
      if (!parsed.length) { toast.error("لا توجد بيانات صالحة"); return; }

      setProgress({ label: "جاري رفع الطلبات...", current: 0, total: parsed.length });
      const BATCH = 100;
      let done = 0;
      for (let i = 0; i < parsed.length; i += BATCH) {
        const chunk = parsed.slice(i, i + BATCH);
        const { error } = await supabase.from("orders").upsert(chunk, { onConflict: "material_number,order_number" });
        if (error) throw error;
        done += chunk.length;
        setProgress({ label: "جاري رفع الطلبات...", current: done, total: parsed.length });
      }
      toast.success(`تم رفع ${parsed.length} طلب`);
      refresh();
    } catch (err: any) { toast.error(err.message); }
    finally { setBusy(false); setProgress(null); e.target.value = ""; }
  }

  const filtered = orders.filter((o) => {
    const s = q.toLowerCase();
    return o.material_number.toLowerCase().includes(s) || o.order_number.toLowerCase().includes(s) || o.order_status.toLowerCase().includes(s) || (names[o.material_number] || "").toLowerCase().includes(s);
  });

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-background"><div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent" /></div>;

  return (
    <div className="min-h-screen bg-background text-foreground">
      {progress && <ProgressOverlay {...progress} />}
      <AppHeader title="حالة الطلبات" subtitle="إدارة وتتبع طلبات المواد" accent="purple">
        <label className="flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-purple-500 to-purple-600 text-white rounded-xl hover:opacity-90 shadow-lg cursor-pointer">
          {busy ? <div className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full" /> : <Upload className="w-5 h-5" />}
          <span className="font-semibold text-sm hidden sm:inline">رفع Excel</span>
          <input type="file" accept=".xlsx,.xls" onChange={handleUpload} disabled={busy} className="hidden" />
        </label>
      </AppHeader>

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="relative mb-6">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث عن الطلبات..." className="w-full pr-12 pl-4 py-4 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-right" />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-6 mb-6">
          <StatCard label="إجمالي الطلبات" value={orders.length} />
          <StatCard label="مكتملة" value={orders.filter((o) => /مكتمل|complete|تم/i.test(o.order_status)).length} color="text-green-600" />
          <StatCard label="قيد التنفيذ" value={orders.filter((o) => /قيد|pending|جاري/i.test(o.order_status)).length} color="text-yellow-600" />
          <StatCard label="ملغاة" value={orders.filter((o) => /ملغى|cancel|فشل/i.test(o.order_status)).length} color="text-red-600" />
        </div>

        <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-muted/50 border-b border-border">
                <tr>
                  {["رقم المادة", "اسم المادة", "رقم الطلب", "الكمية", "الحالة", "التاريخ"].map((h) => (
                    <th key={h} className="px-6 py-4 text-right text-sm font-bold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.map((o) => (
                  <tr key={o.id} className="hover:bg-muted/40">
                    <td className="px-6 py-4 text-sm font-medium">{o.material_number}</td>
                    <td className="px-6 py-4 text-sm text-muted-foreground">{names[o.material_number] || "-"}</td>
                    <td className="px-6 py-4 text-sm font-semibold">{o.order_number}</td>
                    <td className="px-6 py-4"><span className="inline-flex px-3 py-1 bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 rounded-full text-sm font-bold">{o.quantity}</span></td>
                    <td className="px-6 py-4"><span className={`inline-flex px-3 py-1 rounded-full text-xs font-semibold ${statusColor(o.order_status)}`}>{o.order_status}</span></td>
                    <td className="px-6 py-4 text-sm text-muted-foreground">{new Date(o.created_at).toLocaleDateString("ar-EG")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filtered.length === 0 && (
            <div className="text-center py-12"><FileSpreadsheet className="w-16 h-16 text-muted-foreground opacity-30 mx-auto mb-4" /><p className="text-muted-foreground text-lg">لا توجد طلبات</p></div>
          )}
        </div>
      </main>
    </div>
  );
}

function StatCard({ label, value, color = "" }: { label: string; value: number; color?: string }) {
  return <div className="bg-card p-4 sm:p-6 rounded-xl shadow-sm border border-border"><p className="text-xs sm:text-sm text-muted-foreground mb-1">{label}</p><p className={`text-2xl sm:text-3xl font-bold ${color}`}>{value}</p></div>;
}
