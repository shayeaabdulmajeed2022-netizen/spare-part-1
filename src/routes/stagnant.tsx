import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Lock, Upload, Download, RefreshCw, Search, AlertTriangle, Package, DollarSign, Calendar, TrendingDown, ShieldCheck, Trash2, History as HistoryIcon } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import { supabase } from "@/integrations/supabase/client";
import { exportToExcel } from "@/lib/export-excel";
import { toast } from "sonner";

export const Route = createFileRoute("/stagnant")({
  head: () => ({
    meta: [
      { title: "الأصناف التي لم تُصرف — تحليل الركود" },
      { name: "description", content: "تحليل الأصناف الراكدة (3 أشهر / 6 أشهر / سنة) مع استيراد حركات الإكسل." },
    ],
  }),
  component: StagnantPage,
});

const PASSWORD = "123456";
const SESSION_KEY = "stagnant_unlocked_v1";

type Movement = {
  id: number;
  material_number: string;
  material_name: string | null;
  posting_date: string;
  quantity: number;
  amount: number;
};

type StagnantRow = {
  material_number: string;
  material_name: string;
  suppliedQty: number;      // sum of positive quantities in year
  withdrawnQty: number;     // sum of |negative| quantities in year
  remainingQty: number;     // supplied - withdrawn
  lastSupplyQty: number;    // qty of last supply movement
  lastIn: string | null;
  lastOut: string | null;
  unitPrice: number;
  totalValue: number;
  bucket: "year" | "6m" | "3m" | "active";
  year: number;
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

async function sha1(s: string): Promise<string> {
  const buf = new TextEncoder().encode(s);
  const hash = await crypto.subtle.digest("SHA-1", buf);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function StagnantPage() {
  const [unlocked, setUnlocked] = useState(false);
  const [pw, setPw] = useState("");
  const [pwError, setPwError] = useState("");

  useEffect(() => {
    try { if (sessionStorage.getItem(SESSION_KEY) === "1") setUnlocked(true); } catch {}
  }, []);

  async function logAccess(success: boolean, note?: string) {
    try { await supabase.from("stagnant_access_logs").insert({ success, note: note ?? null }); } catch {}
  }

  async function tryUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (pw === PASSWORD) {
      try { sessionStorage.setItem(SESSION_KEY, "1"); } catch {}
      setUnlocked(true);
      setPwError("");
      await logAccess(true, "دخول ناجح");
    } else {
      setPwError("كلمة المرور غير صحيحة");
      await logAccess(false, "كلمة مرور خاطئة");
    }
  }

  if (!unlocked) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center px-4">
        <form onSubmit={tryUnlock} className="w-full max-w-md bg-card border border-border rounded-2xl shadow-xl p-8 text-center">
          <div className="mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-orange-500 to-red-600 flex items-center justify-center mb-4 shadow-lg">
            <Lock className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-xl font-bold mb-2">صفحة محمية</h1>
          <p className="text-sm text-muted-foreground mb-6">يرجى إدخال كلمة المرور للوصول إلى الأصناف التي لم تُصرف</p>
          <input
            type="password"
            autoFocus
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            placeholder="••••••"
            className="w-full px-4 py-3 bg-background border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring text-center font-mono text-lg tracking-widest"
          />
          {pwError && <p className="text-destructive text-sm mt-2">{pwError}</p>}
          <button type="submit" className="mt-4 w-full px-4 py-3 rounded-xl bg-primary text-primary-foreground font-bold shadow-lg hover:opacity-90 flex items-center justify-center gap-2">
            <ShieldCheck className="w-5 h-5" /> دخول
          </button>
        </form>
      </div>
    );
  }

  return <StagnantContent />;
}

const MONTH_NAMES = ["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];

function StagnantContent() {
  const [moves, setMoves] = useState<Movement[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [q, setQ] = useState("");
  const [yearFilter, setYearFilter] = useState<string>("all");
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [bucketFilter, setBucketFilter] = useState<"all" | "year" | "6m" | "3m">("all");

  async function refresh() {
    setLoading(true);
    try {
      const all: Movement[] = [];
      let from = 0;
      const size = 1000;
      while (true) {
        const { data, error } = await supabase
          .from("stagnant_items_movements")
          .select("id,material_number,material_name,posting_date,quantity,amount")
          .order("posting_date", { ascending: false })
          .range(from, from + size - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        all.push(...(data as any));
        if (data.length < size) break;
        from += size;
      }
      setMoves(all);
    } catch (e: any) {
      toast.error("فشل التحميل: " + e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { refresh(); }, []);

  async function handleDeleteAll() {
    if (!confirm("هل أنت متأكد من مسح جميع بيانات الحركات؟ لا يمكن التراجع.")) return;
    if (!confirm("تأكيد نهائي: سيتم حذف كل الحركات وسجلات الاستيراد.")) return;
    try {
      const { error: e1 } = await supabase.from("stagnant_items_movements").delete().gt("id", 0);
      if (e1) throw e1;
      const { error: e2 } = await supabase.from("stagnant_imports").delete().gt("id", 0);
      if (e2) throw e2;
      toast.success("تم مسح جميع البيانات");
      await refresh();
    } catch (err: any) {
      toast.error("فشل المسح: " + err.message);
    }
  }

  async function handleImportFromHistory() {
    if (!confirm("سيتم استيراد جميع الحركات من HISTORY كنسخة مستقلة (سيُستبدل المحتوى الحالي). متابعة؟")) return;
    setImporting(true);
    try {
      const all: any[] = [];
      let from = 0;
      const size = 1000;
      while (true) {
        const { data, error } = await supabase
          .from("stagnant_movements")
          .select("material_number,material_name,posting_date,quantity,amount,row_hash")
          .range(from, from + size - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        all.push(...data);
        if (data.length < size) break;
        from += size;
      }
      if (all.length === 0) {
        toast.error("لا توجد حركات في أرشيف HISTORY");
        return;
      }
      const { data: imp } = await supabase
        .from("stagnant_imports")
        .insert({ filename: `HISTORY-${new Date().toISOString().slice(0,10)}`, rows_count: all.length })
        .select().single();

      await supabase.from("stagnant_items_movements").delete().gt("id", 0);

      const records = all.map((r: any, i: number) => ({
        material_number: r.material_number,
        material_name: r.material_name,
        posting_date: r.posting_date,
        quantity: r.quantity,
        amount: r.amount,
        row_hash: `${r.row_hash}-${i}`,
        import_id: imp?.id ?? null,
      }));

      let inserted = 0;
      const chunk = 500;
      for (let i = 0; i < records.length; i += chunk) {
        const slice = records.slice(i, i + chunk);
        const { error } = await supabase.from("stagnant_items_movements").insert(slice);
        if (error) throw error;
        inserted += slice.length;
      }
      if (imp?.id) {
        await supabase.from("stagnant_imports")
          .update({ rows_inserted: inserted, rows_skipped: all.length - inserted })
          .eq("id", imp.id);
      }
      toast.success(`تم استيراد ${inserted} حركة من HISTORY`);
      await refresh();
    } catch (err: any) {
      toast.error("فشل الاستيراد من HISTORY: " + err.message);
    } finally {
      setImporting(false);
    }
  }

  async function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array", cellDates: false });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: "" });
      if (rows.length === 0) { toast.error("الملف فارغ"); return; }

      const { data: imp, error: impErr } = await supabase
        .from("stagnant_imports")
        .insert({ filename: file.name, rows_count: rows.length })
        .select()
        .single();
      if (impErr) throw impErr;

      const sample = rows[0];
      const kMat = findKey(sample, ["Material", "كود الصنف", "MaterialCode"]);
      const kDesc = findKey(sample, ["Material Description", "MaterialDescription", "الوصف", "Description"]);
      const kDate = findKey(sample, ["Posting Date", "PostingDate", "تاريخ", "Date"]);
      const kQty = findKey(sample, ["Quantity", "Qty", "الكمية"]);
      const kAmt = findKey(sample, ["Amt.in Loc.Cur.", "AmtinLocCur", "Amount", "القيمة"]);

      if (!kMat || !kDate || !kQty) {
        toast.error("الأعمدة الأساسية (Material / Posting Date / Quantity) غير موجودة");
        return;
      }

      const records: { material_number: string; material_name: string | null; posting_date: string; quantity: number; amount: number; row_hash: string; import_id: number }[] = [];
      let skipped = 0;
      for (const r of rows) {
        const mat = String(r[kMat] ?? "").trim();
        const date = parseExcelDate(r[kDate]);
        const qty = toNumber(r[kQty]);
        if (!mat || !date) { skipped++; continue; }
        const amt = kAmt ? toNumber(r[kAmt]) : 0;
        const desc = kDesc ? String(r[kDesc] ?? "").trim() : "";
        const hash = await sha1(`${mat}|${date}|${qty}|${amt}|${desc}`);
        records.push({
          material_number: mat,
          material_name: desc || null,
          posting_date: date,
          quantity: qty,
          amount: amt,
          row_hash: hash,
          import_id: imp.id,
        });
      }

      let inserted = 0;
      const chunk = 500;
      for (let i = 0; i < records.length; i += chunk) {
        const slice = records.slice(i, i + chunk);
        const { error, count } = await supabase
          .from("stagnant_items_movements")
          .upsert(slice, { onConflict: "row_hash", ignoreDuplicates: true, count: "exact" });
        if (error) throw error;
        inserted += count ?? 0;
      }

      await supabase
        .from("stagnant_imports")
        .update({ rows_inserted: inserted, rows_skipped: rows.length - inserted })
        .eq("id", imp.id);

      toast.success(`تم الاستيراد: ${inserted} حركة جديدة، ${rows.length - inserted} متجاهلة (تكرار/خطأ)`);
      await refresh();
    } catch (err: any) {
      toast.error("فشل الاستيراد: " + err.message);
    } finally {
      setImporting(false);
    }
  }

  // Filter movements by month first (year handled in grouping/filter later)
  const movesFilteredByMonth = useMemo(() => {
    if (monthFilter === "all") return moves;
    const mm = parseInt(monthFilter, 10);
    return moves.filter((m) => {
      const d = new Date(m.posting_date);
      return d.getUTCMonth() + 1 === mm;
    });
  }, [moves, monthFilter]);

  const rowsAll = useMemo<StagnantRow[]>(() => {
    if (movesFilteredByMonth.length === 0) return [];
    const byMat = new Map<string, Movement[]>();
    for (const m of movesFilteredByMonth) {
      if (!byMat.has(m.material_number)) byMat.set(m.material_number, []);
      byMat.get(m.material_number)!.push(m);
    }
    const result: StagnantRow[] = [];

    for (const [mat, list] of byMat) {
      const byYear = new Map<number, Movement[]>();
      for (const m of list) {
        const y = new Date(m.posting_date).getUTCFullYear();
        if (!byYear.has(y)) byYear.set(y, []);
        byYear.get(y)!.push(m);
      }
      const name = list.find((m) => m.material_name)?.material_name ?? "";

      for (const [year, yMoves] of byYear) {
        let suppliedQty = 0, withdrawnQty = 0, totalInAmt = 0;
        let lastIn: string | null = null, lastOut: string | null = null;
        let lastSupplyQty = 0;
        for (const m of yMoves) {
          const q = Number(m.quantity);
          if (q > 0) {
            suppliedQty += q;
            totalInAmt += Number(m.amount);
            if (!lastIn || m.posting_date > lastIn) {
              lastIn = m.posting_date;
              lastSupplyQty = q;
            }
          } else if (q < 0) {
            withdrawnQty += Math.abs(q);
            if (!lastOut || m.posting_date > lastOut) lastOut = m.posting_date;
          }
        }
        if (suppliedQty === 0) continue;
        const remainingQty = suppliedQty - withdrawnQty;
        // الصنف يُعتبر "لم يُصرف" فقط إذا كان المتبقي > 0
        if (remainingQty <= 0) continue;
        const unitPrice = suppliedQty > 0 ? Math.abs(totalInAmt / suppliedQty) : 0;
        const totalValue = remainingQty * unitPrice;

        // التاريخ المرجعي = نهاية السنة (بداية السنة التالية)
        // للسنة الحالية نستخدم "الآن" بدلاً من نهاية السنة المستقبلية
        const now = new Date();
        const endOfYear = new Date(year + 1, 0, 1);
        const refDate = endOfYear > now ? now : endOfYear;
        const d90 = new Date(refDate.getTime() - 90 * 86400000);
        const d180 = new Date(refDate.getTime() - 180 * 86400000);
        const d365 = new Date(refDate.getTime() - 365 * 86400000);

        // فترة الركود = المدة بين آخر توريد والتاريخ المرجعي
        const ref = lastIn ? new Date(lastIn) : null;
        let bucket: StagnantRow["bucket"] = "active";
        if (ref) {
          if (ref < d365) bucket = "year";
          else if (ref < d180) bucket = "6m";
          else if (ref < d90) bucket = "3m";
          else bucket = "active";
        }

        result.push({
          material_number: mat,
          material_name: name,
          suppliedQty,
          withdrawnQty,
          remainingQty,
          lastSupplyQty,
          lastIn, lastOut,
          unitPrice,
          totalValue,
          bucket,
          year,
        });
      }
    }
    return result;
  }, [movesFilteredByMonth]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rowsAll.filter((r) => {
      // اعرض كل الأصناف التي لم تُصرف (المتبقي > 0) في كل الفترات والأشهر
      if (yearFilter !== "all" && String(r.year) !== yearFilter) return false;
      if (bucketFilter !== "all" && r.bucket !== bucketFilter) return false;
      if (s && !r.material_number.toLowerCase().includes(s) && !r.material_name.toLowerCase().includes(s)) return false;
      return true;
    });
  }, [rowsAll, q, yearFilter, bucketFilter]);

  const years = useMemo(() => {
    const set = new Set<number>();
    rowsAll.forEach((r) => set.add(r.year));
    return Array.from(set).sort((a, b) => b - a);
  }, [rowsAll]);

  const byYearGroups = useMemo(() => {
    const map = new Map<number, StagnantRow[]>();
    for (const r of filtered) {
      if (!map.has(r.year)) map.set(r.year, []);
      map.get(r.year)!.push(r);
    }
    return Array.from(map.entries()).sort((a, b) => b[0] - a[0]);
  }, [filtered]);

  const stats = useMemo(() => {
    const s = { total: 0, totalSupplied: 0, totalWithdrawn: 0, totalRemaining: 0, totalValue: 0, c3: 0, c6: 0, cy: 0 };
    for (const r of filtered) {
      s.total++;
      s.totalSupplied += r.suppliedQty;
      s.totalWithdrawn += r.withdrawnQty;
      s.totalRemaining += r.remainingQty;
      s.totalValue += r.totalValue;
      if (r.bucket === "3m") s.c3++;
      else if (r.bucket === "6m") s.c6++;
      else if (r.bucket === "year") s.cy++;
    }
    return s;
  }, [filtered]);

  function fmtDate(d: string | null) {
    if (!d) return "-";
    const x = new Date(d); return isNaN(x.getTime()) ? d : x.toLocaleDateString("en-GB");
  }
  function fmtNum(n: number) { return n.toLocaleString("en-US", { maximumFractionDigits: 2 }); }

  const bucketLabel = (b: StagnantRow["bucket"]) => b === "year" ? "أكثر من سنة" : b === "6m" ? "أكثر من 6 أشهر" : b === "3m" ? "أكثر من 3 أشهر" : "نشط";
  const bucketClass = (b: StagnantRow["bucket"]) => b === "year"
    ? "bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300"
    : b === "6m" ? "bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300"
    : b === "3m" ? "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300"
    : "bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300";

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent" />
    </div>;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <AppHeader
        title="الأصناف التي لم تُصرف"
        subtitle="تحليل الركود حسب فترات الصرف والسنة"
        accent="orange"
        actions={[
          {
            label: importing ? "جاري الاستيراد..." : "استيراد Excel",
            icon: Upload,
            highlight: true,
            fileInput: { accept: ".xlsx,.xls,.csv", onChange: handleImport, disabled: importing },
          },
          {
            label: importing ? "جاري التحميل..." : "استيراد من HISTORY",
            icon: HistoryIcon,
            onClick: handleImportFromHistory,
          },
          { label: "تحديث", icon: RefreshCw, onClick: refresh },
          {
            label: "تصدير Excel",
            icon: Download,
            onClick: () => {
              const out = filtered.map((r) => ({
                "السنة": r.year,
                "كود الصنف": r.material_number,
                "اسم الصنف": r.material_name,
                "الكمية الموردة": r.suppliedQty,
                "الكمية المسحوبة": r.withdrawnQty,
                "الكمية المتبقية": r.remainingQty,
                "كمية آخر توريد": r.lastSupplyQty,
                "آخر توريد": fmtDate(r.lastIn),
                "آخر صرف": fmtDate(r.lastOut),
                "سعر الوحدة": r.unitPrice.toFixed(2),
                "القيمة الإجمالية": r.totalValue.toFixed(2),
                "فترة الركود": bucketLabel(r.bucket),
              }));
              if (!exportToExcel(out, "الأصناف-الراكدة")) toast.error("لا يوجد بيانات للتصدير");
              else toast.success(`تم تصدير ${out.length} صنف`);
            },
          },
          { label: "مسح جميع البيانات", icon: Trash2, onClick: handleDeleteAll, danger: true },
        ]}
      />

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-3 sm:gap-4 mb-6">
          <StatCard icon={Package} label="إجمالي الأصناف" value={fmtNum(stats.total)} color="text-primary" />
          <StatCard icon={TrendingDown} label="إجمالي الموردة" value={fmtNum(stats.totalSupplied)} color="text-blue-600" />
          <StatCard icon={TrendingDown} label="إجمالي المسحوبة" value={fmtNum(stats.totalWithdrawn)} color="text-purple-600" />
          <StatCard icon={Package} label="إجمالي المتبقي" value={fmtNum(stats.totalRemaining)} color="text-cyan-600" />
          <StatCard icon={DollarSign} label="إجمالي القيمة" value={fmtNum(stats.totalValue)} color="text-green-600" />
          <StatCard icon={Calendar} label="ركود > 3 أشهر" value={fmtNum(stats.c3)} color="text-amber-600" onClick={() => setBucketFilter(bucketFilter === "3m" ? "all" : "3m")} active={bucketFilter === "3m"} />
          <StatCard icon={Calendar} label="ركود > 6 أشهر" value={fmtNum(stats.c6)} color="text-orange-600" onClick={() => setBucketFilter(bucketFilter === "6m" ? "all" : "6m")} active={bucketFilter === "6m"} />
          <StatCard icon={AlertTriangle} label="ركود > سنة" value={fmtNum(stats.cy)} color="text-red-600" onClick={() => setBucketFilter(bucketFilter === "year" ? "all" : "year")} active={bucketFilter === "year"} />
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-4">
          <div className="relative md:col-span-2">
            <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث برقم أو اسم الصنف..."
              className="w-full pr-12 pl-4 py-3 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring text-right" />
          </div>
          <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className="px-4 py-3 bg-card border border-input rounded-xl text-right">
            <option value="all">كل السنوات</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <select value={monthFilter} onChange={(e) => setMonthFilter(e.target.value)} className="px-4 py-3 bg-card border border-input rounded-xl text-right">
            <option value="all">كل الأشهر</option>
            {MONTH_NAMES.map((n, i) => <option key={i} value={i + 1}>{n}</option>)}
          </select>
        </div>

        {moves.length === 0 ? (
          <div className="bg-card border border-border rounded-xl p-12 text-center">
            <Upload className="w-12 h-12 mx-auto text-muted-foreground opacity-40 mb-3" />
            <p className="text-muted-foreground mb-2">لا توجد بيانات حركات بعد</p>
            <p className="text-sm text-muted-foreground mb-5">قم برفع ملف Excel يحتوي على حركات المخزون لبدء التحليل</p>
            <label className={`inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-primary text-primary-foreground font-bold shadow-lg cursor-pointer hover:opacity-90 ${importing ? "opacity-60 pointer-events-none" : ""}`}>
              <Upload className="w-5 h-5" />
              {importing ? "جاري الاستيراد..." : "استيراد Excel"}
              <input type="file" accept=".xlsx,.xls,.csv" onChange={handleImport} disabled={importing} className="hidden" />
            </label>
          </div>
        ) : byYearGroups.length === 0 ? (
          <div className="bg-card border border-border rounded-xl p-12 text-center">
            <AlertTriangle className="w-12 h-12 mx-auto text-muted-foreground opacity-40 mb-2" />
            <p className="text-muted-foreground">لا توجد أصناف مطابقة للتصفية</p>
          </div>
        ) : (
          byYearGroups.map(([year, list]) => {
            const ySup = list.reduce((s, r) => s + r.suppliedQty, 0);
            const yWith = list.reduce((s, r) => s + r.withdrawnQty, 0);
            const yRem = list.reduce((s, r) => s + r.remainingQty, 0);
            const yVal = list.reduce((s, r) => s + r.totalValue, 0);
            return (
              <section key={year} className="mb-8">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-lg sm:text-xl font-bold flex items-center gap-2">
                    <Calendar className="w-5 h-5 text-orange-600" />
                    سنة {year}
                    <span className="text-sm font-normal text-muted-foreground">— {list.length} صنف</span>
                  </h2>
                  <div className="text-xs sm:text-sm text-muted-foreground flex flex-wrap gap-3">
                    <span>الموردة: <b className="text-blue-600">{fmtNum(ySup)}</b></span>
                    <span>المسحوبة: <b className="text-purple-600">{fmtNum(yWith)}</b></span>
                    <span>المتبقي: <b className="text-cyan-600">{fmtNum(yRem)}</b></span>
                    <span>القيمة: <b className="text-green-600">{fmtNum(yVal)}</b></span>
                  </div>
                </div>
                <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-right">
                      <thead className="bg-muted/60">
                        <tr className="text-xs font-bold text-muted-foreground">
                          <th className="px-3 py-3">كود الصنف</th>
                          <th className="px-3 py-3">اسم الصنف</th>
                          <th className="px-3 py-3">الكمية الموردة</th>
                          <th className="px-3 py-3">الكمية المسحوبة</th>
                          <th className="px-3 py-3">المتبقي</th>
                          <th className="px-3 py-3">كمية آخر توريد</th>
                          <th className="px-3 py-3">آخر توريد</th>
                          <th className="px-3 py-3">آخر صرف</th>
                          <th className="px-3 py-3">سعر الوحدة</th>
                          <th className="px-3 py-3">القيمة</th>
                          <th className="px-3 py-3">فترة الركود</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((r, idx) => (
                          <tr key={`${r.material_number}-${r.year}-${idx}`} className="border-t border-border hover:bg-muted/40">
                            <td className="px-3 py-2.5 font-mono text-xs">{r.material_number}</td>
                            <td className="px-3 py-2.5 text-xs line-clamp-1 max-w-[240px]">{r.material_name || "-"}</td>
                            <td className="px-3 py-2.5 text-center font-semibold text-blue-600">{fmtNum(r.suppliedQty)}</td>
                            <td className="px-3 py-2.5 text-center font-semibold text-purple-600">{fmtNum(r.withdrawnQty)}</td>
                            <td className="px-3 py-2.5 text-center font-bold text-cyan-600">{fmtNum(r.remainingQty)}</td>
                            <td className="px-3 py-2.5 text-center text-xs">{fmtNum(r.lastSupplyQty)}</td>
                            <td className="px-3 py-2.5 text-xs text-muted-foreground whitespace-nowrap" dir="ltr">{fmtDate(r.lastIn)}</td>
                            <td className="px-3 py-2.5 text-xs text-muted-foreground whitespace-nowrap" dir="ltr">{fmtDate(r.lastOut)}</td>
                            <td className="px-3 py-2.5 text-center text-xs">{fmtNum(r.unitPrice)}</td>
                            <td className="px-3 py-2.5 text-center font-semibold text-xs text-green-600">{fmtNum(r.totalValue)}</td>
                            <td className="px-3 py-2.5 text-center">
                              <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${bucketClass(r.bucket)}`}>
                                {bucketLabel(r.bucket)}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            );
          })
        )}
      </main>
    </div>
  );
}

function StatCard({ icon: Icon, label, value, color = "text-foreground", onClick, active }: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  color?: string;
  onClick?: () => void;
  active?: boolean;
}) {
  const interactive = !!onClick;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!interactive}
      className={`bg-card border rounded-xl p-3 sm:p-4 text-right shadow-sm transition-all ${interactive ? "cursor-pointer hover:shadow-md hover:-translate-y-0.5" : ""} ${active ? "border-primary ring-2 ring-primary/30" : "border-border"}`}
    >
      <div className="flex items-center justify-between mb-1">
        <Icon className={`w-5 h-5 ${color}`} />
      </div>
      <p className={`text-xl sm:text-2xl font-bold ${color}`}>{value}</p>
      <p className="text-[11px] sm:text-xs text-muted-foreground mt-1">{label}</p>
    </button>
  );
}
