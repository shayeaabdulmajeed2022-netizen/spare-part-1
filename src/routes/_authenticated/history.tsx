import { createFileRoute, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Upload, Download, Search, History as HistoryIcon, TrendingUp, TrendingDown, Calendar, Package, ArrowRight, Activity, Trash2 } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import { supabase } from "@/integrations/supabase/client";
import { listHistoryMovements } from "@/lib/parts-db";
import { exportToExcel } from "@/lib/export-excel";
import { toast } from "sonner";
import { PermissionGate } from "@/components/parts/NoAccess";
import { planHistoryImport, type HistoryImportRow, type StoredHistoryRow } from "@/lib/history-import";

export const Route = createFileRoute("/_authenticated/history")({
  head: () => ({
    meta: [
      { title: "HISTORY — أرشيف حركة الأصناف" },
      { name: "description", content: "استيراد وعرض حركات الأصناف من ملف Excel مع فلترة بالسنة والشهر." },
      { property: "og:title", content: "HISTORY — أرشيف حركة الأصناف" },
      { property: "og:description", content: "استيراد وعرض حركات الأصناف من ملف Excel مع فلترة بالسنة والشهر." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>) => ({
    material: typeof s.material === "string" ? s.material : undefined,
  }),
  component: () => (
    <PermissionGate permission="history_view">
      <HistoryPage />
    </PermissionGate>
  ),
});

type Movement = {
  id: number;
  material_number: string;
  material_name: string | null;
  posting_date: string;
  quantity: number;
  amount: number;
};

function parseExcelDate(v: any): string | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") {
    const d = new Date(Date.UTC(1899, 11, 30) + v * 86400000);
    return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (m) {
    let [_, d, mo, y] = m;
    if (y.length === 2) y = "20" + y;
    return `${y.padStart(4, "0")}-${mo.padStart(2, "0")}-${d.padStart(2, "0")}`;
  }
  const d2 = new Date(s);
  return isNaN(d2.getTime()) ? null : d2.toISOString().slice(0, 10);
}

function toNumber(v: any): number {
  if (v == null || v === "") return 0;
  if (typeof v === "number") return v;
  const s = String(v).replace(/,/g, "").replace(/\s/g, "").replace(/[^\d.\-]/g, "");
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function findKey(row: Record<string, any>, candidates: string[]): string | undefined {
  const keys = Object.keys(row);
  for (const c of candidates) {
    const k = keys.find((k) => k.toLowerCase().replace(/[\s._]/g, "") === c.toLowerCase().replace(/[\s._]/g, ""));
    if (k) return k;
  }
  return undefined;
}

function HistoryPage() {
  const search = useSearch({ from: "/_authenticated/history" });
  const [movements, setMovements] = useState<Movement[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState(search.material ?? "");
  const [yearFilter, setYearFilter] = useState<string>("all");
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [selected, setSelected] = useState<string | null>(search.material ?? null);

  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (search.material) {
      setQuery(search.material);
      setSelected(search.material);
    }
  }, [search.material]);

  async function load() {
    setLoading(true);
    try {
      setMovements((await listHistoryMovements()) as Movement[]);
    } catch (e: any) {
      toast.error("فشل تحميل البيانات: " + e.message);
    } finally { setLoading(false); }
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array", cellDates: false });
      const sheetName = wb.SheetNames[0];
      const ws = sheetName ? wb.Sheets[sheetName] : undefined;
      if (!ws) throw new Error("لا توجد ورقة بيانات في الملف");
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: "" });
      if (!rows.length) throw new Error("الملف فارغ");
      const sample = rows[0];
      if (!sample) throw new Error("الملف فارغ");
      const kMat = findKey(sample, ["Material", "رقم المادة", "المادة"]);
      const kDesc = findKey(sample, ["Material Description", "الوصف", "Description"]);
      const kDate = findKey(sample, ["Date", "Posting Date", "التاريخ"]);
      const kQty = findKey(sample, ["Quantity", "الكمية", "Qty"]);
      const kAmt = findKey(sample, ["Amt.in Loc.Cur.", "Amount", "المبلغ", "AmtinLocCur"]);
      const kDoc = findKey(sample, ["Material Document", "Document Number", "رقم المستند"]);
      const kDocYear = findKey(sample, ["Material Document Year", "Document Year", "سنة المستند"]);
      const kDocItem = findKey(sample, ["Material Document Item", "Document Item", "رقم بند المستند"]);
      if (!kMat || !kDate || !kQty) throw new Error("لم يتم العثور على الأعمدة المطلوبة");

      const parsed: HistoryImportRow[] = [];
      for (const r of rows) {
        const mat = String(r[kMat] ?? "").trim();
        const date = parseExcelDate(r[kDate]);
        const qty = toNumber(r[kQty]);
        if (!mat || !date) continue;
        const desc = kDesc ? String(r[kDesc] ?? "").trim() : "";
        const amt = kAmt ? toNumber(r[kAmt]) : 0;
        parsed.push({
          material_number: mat, material_name: desc || null,
          posting_date: date, quantity: qty, amount: amt,
          ...(kDoc ? { document_number: String(r[kDoc] ?? "").trim() } : {}),
          ...(kDocYear ? { document_year: String(r[kDocYear] ?? "").trim() } : {}),
          ...(kDocItem ? { document_item: String(r[kDocItem] ?? "").trim() } : {}),
        });
      }
      if (!parsed.length) throw new Error("لا توجد حركات صحيحة للاستيراد");
      // Always reconcile against live, paginated data, not an offline or truncated snapshot.
      const existing: StoredHistoryRow[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase.from("stagnant_movements")
          .select("id, material_number, material_name, posting_date, quantity, amount, row_hash")
          .order("id").range(offset, offset + 999);
        if (error) throw error;
        existing.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      const plan = await planHistoryImport(parsed, existing);
      for (const row of plan.updated) {
        if (row.id === undefined) throw new Error("تعذر تحديد الحركة المطلوب تحديثها");
        const { id, ...changes } = row;
        const { data, error } = await supabase.from("stagnant_movements")
          .update(changes).eq("id", id).select("id");
        if (error) throw error;
        if (!data?.length) throw new Error("لم يتم حفظ تحديث الحركة؛ تحقق من الصلاحيات");
      }
      const writes = plan.added;
      const chunk = 500;
      for (let i = 0; i < writes.length; i += chunk) {
        const { error } = await supabase.from("stagnant_movements")
          .upsert(writes.slice(i, i + chunk), { onConflict: "row_hash" });
        if (error) throw error;
      }
      const { error: logError } = await supabase.from("stagnant_imports").insert({
        filename: file.name, rows_count: rows.length, rows_inserted: plan.added.length,
        rows_skipped: plan.unchanged + plan.duplicates + rows.length - parsed.length,
      });
      if (logError) toast.warning("تم حفظ الحركات، لكن تعذر تسجيل ملخص الاستيراد");
      toast.success(`تمت إضافة ${plan.added.length} حركة جديدة، وتحديث ${plan.updated.length}، وتجاهل ${plan.unchanged + plan.duplicates} متكررة دون حذف البيانات القديمة`);
      await load();
    } catch (err: any) {
      toast.error("فشل الاستيراد: " + err.message);
    } finally {
      setImporting(false);
      e.target.value = "";
    }
  }

  // Group by material
  const byMaterial = useMemo(() => {
    const map = new Map<string, { name: string; movements: Movement[] }>();
    for (const m of movements) {
      const cur = map.get(m.material_number) ?? { name: m.material_name ?? "", movements: [] };
      cur.movements.push(m);
      if (!cur.name && m.material_name) cur.name = m.material_name;
      map.set(m.material_number, cur);
    }
    return map;
  }, [movements]);

  const availableYears = useMemo(() => {
    const s = new Set<number>();
    movements.forEach((m) => s.add(new Date(m.posting_date).getFullYear()));
    return Array.from(s).sort((a, b) => b - a);
  }, [movements]);

  const filteredList = useMemo(() => {
    const q = query.trim().toLowerCase();
    const items = Array.from(byMaterial.entries()).map(([code, v]) => ({
      code, name: v.name, count: v.movements.length,
      lastDate: v.movements[0]?.posting_date ?? "",
    }));
    return items.filter((it) => {
      if (!q) return true;
      return it.code.toLowerCase().includes(q) || it.name.toLowerCase().includes(q);
    }).sort((a, b) => (b.lastDate > a.lastDate ? 1 : -1));
  }, [byMaterial, query]);

  const detail = useMemo(() => {
    if (!selected) return null;
    const v = byMaterial.get(selected);
    if (!v) return null;
    const filtered = v.movements.filter((m) => {
      const d = new Date(m.posting_date);
      if (yearFilter !== "all" && d.getFullYear() !== Number(yearFilter)) return false;
      if (monthFilter !== "all" && d.getMonth() + 1 !== Number(monthFilter)) return false;
      return true;
    });
    let supplied = 0, withdrawn = 0;
    for (const m of filtered) {
      if (m.quantity > 0) supplied += m.quantity;
      else withdrawn += Math.abs(m.quantity);
    }
    return { name: v.name, movements: filtered, supplied, withdrawn, remaining: supplied - withdrawn };
  }, [selected, byMaterial, yearFilter, monthFilter]);

  return (
    <div className="min-h-screen bg-background">
      <AppHeader
        title="HISTORY — أرشيف حركة الأصناف"
        subtitle="عرض حركة كل صنف من ملف الاكسل"
        accent="indigo"
        actions={[
          { permission: "excel_import", label: importing ? "جاري الاستيراد..." : "استيراد Excel", icon: Upload, highlight: true,
            fileInput: { accept: ".xlsx,.xls,.csv", onChange: handleImport, disabled: importing } },
          { permission: "excel_export", label: "تصدير", icon: Download, onClick: () => {
            if (!detail) { toast.error("اختر صنف أولاً"); return; }
            exportToExcel(detail.movements.map((m) => ({
              "رقم المادة": m.material_number,
              "الوصف": m.material_name ?? "",
              "التاريخ": m.posting_date,
              "الكمية": m.quantity,
              "النوع": m.quantity > 0 ? "توريد" : "صرف",
              "المبلغ": m.amount,
            })), `history-${selected}`);
          }},
          { permission: "excel_import", label: "مسح كل البيانات", icon: Trash2, danger: true, onClick: async () => {
            if (!confirm("سيتم مسح جميع حركات الأصناف نهائياً. متابعة؟")) return;
            try {
              const { error } = await supabase.from("stagnant_movements").delete().gte("id", 0);
              if (error) throw error;
              try { await supabase.from("stagnant_imports").delete().gte("id", 0); } catch {}
              toast.success("تم مسح كل البيانات");
              setSelected(null);
              await load();
            } catch (e: any) { toast.error("فشل المسح: " + e.message); }
          }},
        ]}
      />
      <main className="max-w-[1600px] mx-auto p-4 sm:p-6">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Item list */}
          <section className="lg:col-span-1 bg-card border border-border rounded-xl p-4">
            <div className="flex items-center gap-2 mb-3">
              <HistoryIcon className="w-5 h-5 text-indigo-600" />
              <h2 className="font-bold">الأصناف ({filteredList.length})</h2>
            </div>
            <div className="relative mb-3">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input
                value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder="بحث برقم أو اسم..."
                className="w-full pr-10 pl-3 py-2 bg-background border border-input rounded-lg text-sm"
              />
            </div>
            {loading ? (
              <p className="text-center text-muted-foreground py-8 text-sm">جاري التحميل...</p>
            ) : filteredList.length === 0 ? (
              <div className="text-center py-8">
                <Package className="w-10 h-10 mx-auto text-muted-foreground/40 mb-2" />
                <p className="text-sm text-muted-foreground">لا توجد بيانات. قم باستيراد ملف Excel.</p>
              </div>
            ) : (
              <div className="space-y-1 max-h-[70vh] overflow-y-auto">
                {filteredList.map((it) => (
                  <button
                    key={it.code}
                    onClick={() => setSelected(it.code)}
                    className={`w-full text-right p-2 rounded-lg border transition ${selected === it.code ? "bg-indigo-50 dark:bg-indigo-900/30 border-indigo-500" : "border-border hover:bg-muted"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="font-mono text-xs font-bold truncate">{it.code}</p>
                        <p className="text-xs text-muted-foreground truncate">{it.name}</p>
                      </div>
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-muted font-bold">{it.count}</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {/* Detail */}
          <section className="lg:col-span-2 bg-card border border-border rounded-xl p-4">
            {!detail ? (
              <div className="text-center py-16">
                <Activity className="w-14 h-14 mx-auto text-muted-foreground/30 mb-3" />
                <p className="text-muted-foreground">اختر صنفاً لعرض حركته</p>
              </div>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row items-start justify-between gap-3 mb-4">
                  <div>
                    <p className="text-xs text-muted-foreground">رقم المادة</p>
                    <p className="font-mono font-bold text-lg">{selected}</p>
                    <p className="text-sm text-muted-foreground mt-1">{detail.name}</p>
                  </div>
                  <div className="flex gap-2 flex-wrap w-full sm:w-auto justify-end sm:justify-start">
                    <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)}
                      className="px-3 py-2 bg-background border border-input rounded-lg text-sm">
                      <option value="all">كل السنوات</option>
                      {availableYears.map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                    <select value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)}
                      className="px-3 py-2 bg-background border border-input rounded-lg text-sm">
                      <option value="all">كل الأشهر</option>
                      {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                        <option key={m} value={m}>شهر {m}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 mb-4">
                  <div className="p-3 rounded-lg bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800">
                    <div className="flex items-center gap-1 text-green-700 dark:text-green-300 text-xs mb-1">
                      <TrendingUp className="w-3 h-3" /> موردة
                    </div>
                    <p className="font-bold text-green-700 dark:text-green-300">{detail.supplied.toLocaleString()}</p>
                  </div>
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800">
                    <div className="flex items-center gap-1 text-red-700 dark:text-red-300 text-xs mb-1">
                      <TrendingDown className="w-3 h-3" /> مصروفة
                    </div>
                    <p className="font-bold text-red-700 dark:text-red-300">{detail.withdrawn.toLocaleString()}</p>
                  </div>
                  <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800">
                    <div className="flex items-center gap-1 text-blue-700 dark:text-blue-300 text-xs mb-1">
                      <Package className="w-3 h-3" /> المتبقي
                    </div>
                    <p className="font-bold text-blue-700 dark:text-blue-300">{detail.remaining.toLocaleString()}</p>
                  </div>
                </div>

                <div className="overflow-x-auto max-h-[60vh] overflow-y-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted sticky top-0">
                      <tr>
                        <th className="p-2 text-right">التاريخ</th>
                        <th className="p-2 text-right">النوع</th>
                        <th className="p-2 text-right">الكمية</th>
                        <th className="p-2 text-right">المبلغ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.movements.map((m) => (
                        <tr key={m.id} className="border-t border-border">
                          <td className="p-2"><Calendar className="w-3 h-3 inline ml-1 text-muted-foreground" />{m.posting_date}</td>
                          <td className="p-2">
                            {m.quantity > 0 ? (
                              <span className="px-2 py-0.5 rounded-full text-xs bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300">توريد</span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-xs bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300">صرف</span>
                            )}
                          </td>
                          <td className={`p-2 font-mono font-bold ${m.quantity > 0 ? "text-green-600" : "text-red-600"}`}>{m.quantity.toLocaleString()}</td>
                          <td className="p-2 font-mono">{m.amount.toLocaleString()}</td>
                        </tr>
                      ))}
                      {detail.movements.length === 0 && (
                        <tr><td colSpan={4} className="p-8 text-center text-muted-foreground">لا حركات ضمن الفلتر</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
