import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Search, ArrowUp, ArrowDown, History, Calendar, X, Download } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import { type StockMovement, listMaterials, listStockMovements } from "@/lib/parts-db";
import { supabase } from "@/integrations/supabase/client";
import { exportToExcel } from "@/lib/export-excel";
import { toast } from "sonner";
import { PermissionGate } from "@/components/parts/NoAccess";

export const Route = createFileRoute("/_authenticated/movements")({
  head: () => ({
    meta: [
      { title: "أرشيف حركة الأصناف — قطع الغيار" },
      { name: "description", content: "سجل تفصيلي لكل حركات الزيادة والنقصان في كميات المواد." },
      { property: "og:title", content: "أرشيف حركة الأصناف — قطع الغيار" },
      { property: "og:description", content: "سجل تفصيلي لكل حركات الزيادة والنقصان في كميات المواد." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <PermissionGate permission="movement_archive_view">
      <MovementsPage />
    </PermissionGate>
  ),
});

function fmt(d: string) {
  const date = new Date(d);
  if (isNaN(date.getTime())) return "-";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function MovementsPage() {
  const [moves, setMoves] = useState<StockMovement[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [type, setType] = useState<"all" | "in" | "out">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [focused, setFocused] = useState<string | null>(null); // material_number for SP history view

  useEffect(() => {
    (async () => {
      try {
        const rows = await listStockMovements();
        setMoves(rows);
        // أسماء الأصناف من النسخة المحلية (تعمل بدون إنترنت)
        const mats = await listMaterials();
        const map: Record<string, string> = {};
        for (const m of mats) if (m?.name) map[m.material_number] = m.name;
        setNames(map);
      } catch (e: any) {
        toast.error("فشل التحميل: " + e.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const nameOf = (m: StockMovement) => (m.material_name?.trim() || names[m.material_number] || "");

  const filtered = useMemo(() => {
    const seen = new Set<string>();
    return moves.filter((m) => {
      // Guard against duplicate log rows for the same change
      const key = `${m.material_number}|${m.created_at}|${m.change}|${m.quantity_before}|${m.quantity_after}`;
      if (seen.has(key)) return false;
      seen.add(key);
      if (focused && m.material_number !== focused) return false;
      if (type === "in" && m.change <= 0) return false;
      if (type === "out" && m.change >= 0) return false;
      const s = q.toLowerCase();
      if (s && !m.material_number.toLowerCase().includes(s) && !nameOf(m).toLowerCase().includes(s)) return false;
      if (from && new Date(m.created_at) < new Date(from)) return false;
      if (to && new Date(m.created_at) > new Date(to + "T23:59:59")) return false;
      return true;
    });
  }, [moves, q, type, from, to, focused, names]);

  const totals = useMemo(() => {
    const inc = filtered.filter((m) => m.change > 0).reduce((s, m) => s + m.change, 0);
    const dec = filtered.filter((m) => m.change < 0).reduce((s, m) => s + Math.abs(m.change), 0);
    return { inc, dec, net: inc - dec };
  }, [filtered]);

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent" />
    </div>;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <AppHeader
        title="أرشيف حركة الأصناف"
        subtitle="سجل تفصيلي بكل حركات الكميات"
        accent="purple"
        actions={[
          {
            label: "تنزيل Excel",
            permission: "excel_export",
            icon: Download,
            highlight: true,
            onClick: () => {
              const rows = filtered.map((m) => ({
                "التاريخ": fmt(m.created_at),
                "رقم المادة": m.material_number,
                "الاسم": nameOf(m),
                "قبل": m.quantity_before,
                "التغيير": m.change,
                "بعد": m.quantity_after,
                "النوع": m.change > 0 ? "زيادة" : "نقص",
                "السبب": m.reason ?? "",
                "مرجع": m.reference ?? "",
              }));
              if (!exportToExcel(rows, "حركة-الأصناف")) toast.error("لا توجد حركات للتصدير");
              else toast.success(`تم تصدير ${rows.length} حركة`);
            },
          },
        ]}
      />

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {focused && (
          <div className="mb-4 flex items-center justify-between bg-purple-50 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800 rounded-xl px-4 py-3">
            <div className="flex items-center gap-2">
              <History className="w-5 h-5 text-purple-600" />
              <span className="font-bold text-sm">S.P — سجل صنف واحد:</span>
              <span className="font-mono text-sm text-purple-700 dark:text-purple-300">{focused}</span>
            </div>
            <button onClick={() => setFocused(null)} className="p-1.5 rounded-lg hover:bg-purple-100 dark:hover:bg-purple-900/50">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <div className="relative mb-4">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input
            type="text"
            placeholder="ابحث برقم أو اسم المادة..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-full pr-12 pl-4 py-3 sm:py-4 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-right"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 mb-4">
          <select value={type} onChange={(e) => setType(e.target.value as any)} className="w-full px-4 py-3 bg-card border border-input rounded-xl text-right">
            <option value="all">كل الحركات</option>
            <option value="in">زيادة فقط</option>
            <option value="out">نقصان فقط</option>
          </select>
          <div className="relative">
            <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-full pr-10 pl-4 py-3 bg-card border border-input rounded-xl" placeholder="من" />
          </div>
          <div className="relative">
            <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-full pr-10 pl-4 py-3 bg-card border border-input rounded-xl" placeholder="إلى" />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 sm:gap-6 mb-6">
          <Stat label="إجمالي الحركات" value={filtered.length} active={type === "all"} onClick={() => setType("all")} />
          <Stat label="مجموع الزيادة" value={`+${totals.inc}`} color="text-green-600" active={type === "in"} onClick={() => setType(type === "in" ? "all" : "in")} />
          <Stat label="مجموع النقص" value={`-${totals.dec}`} color="text-red-600" active={type === "out"} onClick={() => setType(type === "out" ? "all" : "out")} />
        </div>

        {filtered.length === 0 ? (
          <div className="bg-card border border-border rounded-xl p-12 text-center">
            <History className="w-12 h-12 mx-auto text-muted-foreground opacity-40 mb-2" />
            <p className="text-muted-foreground">لا توجد حركات مطابقة</p>
          </div>
        ) : (
          <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-muted/60">
                  <tr className="text-xs font-bold text-muted-foreground">
                    <th className="px-3 py-3">التاريخ</th>
                    <th className="px-3 py-3">رقم المادة</th>
                    <th className="px-3 py-3">الاسم</th>
                    <th className="px-3 py-3">قبل</th>
                    <th className="px-3 py-3">التغيير</th>
                    <th className="px-3 py-3">بعد</th>
                    <th className="px-3 py-3">السبب</th>
                    <th className="px-3 py-3">S.P</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((m) => (
                    <tr key={m.id} className="border-t border-border hover:bg-muted/40">
                      <td className="px-3 py-2.5 text-xs text-muted-foreground whitespace-nowrap" dir="ltr">{fmt(m.created_at)}</td>
                      <td className="px-3 py-2.5 font-mono text-xs">{m.material_number}</td>
                      <td className="px-3 py-2.5 text-xs line-clamp-1 max-w-[200px]">{nameOf(m) || "-"}</td>
                      <td className="px-3 py-2.5 text-center text-muted-foreground">{m.quantity_before}</td>
                      <td className="px-3 py-2.5 text-center">
                        <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold ${m.change > 0 ? "bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300" : "bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300"}`}>
                          {m.change > 0 ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />}
                          {Math.abs(m.change)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center font-semibold">{m.quantity_after}</td>
                      <td className="px-3 py-2.5 text-xs text-muted-foreground">{m.reason ?? "-"}</td>
                      <td className="px-3 py-2.5 text-center">
                        {focused !== m.material_number && (
                          <button
                            onClick={() => setFocused(m.material_number)}
                            className="px-2 py-1 rounded-lg bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-300 text-[11px] font-bold hover:bg-purple-200"
                            title="عرض سجل هذا الصنف فقط"
                          >
                            S.P
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function Stat({ label, value, color = "text-foreground", active, onClick }: { label: string; value: number | string; color?: string; active?: boolean; onClick?: () => void }) {
  const interactive = !!onClick;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!interactive}
      className={`bg-card border rounded-xl p-3 sm:p-4 text-center shadow-sm transition-all ${interactive ? "cursor-pointer hover:shadow-md hover:-translate-y-0.5 active:translate-y-0" : ""} ${active ? "border-primary ring-2 ring-primary/30" : "border-border"}`}
    >
      <p className={`text-2xl sm:text-3xl font-bold ${color}`}>{value}</p>
      <p className="text-xs sm:text-sm text-muted-foreground mt-1">{label}</p>
    </button>
  );
}
