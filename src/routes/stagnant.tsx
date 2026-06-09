import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Lock, Upload, Download, RefreshCw, Search, AlertTriangle, Package, DollarSign, Calendar, TrendingDown, ShieldCheck } from "lucide-react";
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
  currentQty: number;
  issuedQty: number;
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
  // Try DD.MM.YYYY or DD/MM/YYYY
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

function StagnantContent() {
  const [moves, setMoves] = useState<Movement[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [q, setQ] = useState("");
  const [yearFilter, setYearFilter] = useState<string>("all");
  const [bucketFilter, setBucketFilter] = useState<"all" | "year" | "6m" | "3m">("all");

  async function refresh() {
    setLoading(true);
    try {
      // Fetch all (paginate to avoid 1000 limit)
      const all: Movement[] = [];
      let from = 0;
      const size = 1000;
      while (true) {
        const { data, error } = await supabase
          .from("stagnant_movements")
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

      // Create import record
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

      // Insert in chunks with onConflict on row_hash
      let inserted = 0;
      const chunk = 500;
      for (let i = 0; i < records.length; i += chunk) {
        const slice = records.slice(i, i + chunk);
        const { error, count } = await supabase
          .from("stagnant_movements")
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

  // ===== Compute stagnant per (material, year) =====
  const rowsAll = useMemo<StagnantRow[]>(() => {
    if (moves.length === 0) return [];
    // Group by material
    const byMat = new Map<string, Movement[]>();
    for (const m of moves) {
      if (!byMat.has(m.material_number)) byMat.set(m.material_number, []);
      byMat.get(m.material_number)!.push(m);
    }
    const result: StagnantRow[] = [];
    const now = new Date();
    const d90 = new Date(now.getTime() - 90 * 86400000);
    const d180 = new Date(now.getTime() - 180 * 86400000);
    const d365 = new Date(now.getTime() - 365 * 86400000);

    for (const [mat, list] of byMat) {
      // Group by year (of posting_date)
      const byYear = new Map<number, Movement[]>();
      for (const m of list) {
        const y = new Date(m.posting_date).getUTCFullYear();
        if (!byYear.has(y)) byYear.set(y, []);
        byYear.get(y)!.push(m);
      }
      const name = list.find((m) => m.material_name)?.material_name ?? "";

      for (const [year, yMoves] of byYear) {
        let qty = 0, totalInQty = 0, totalInAmt = 0, issuedQty = 0;
        let lastIn: string | null = null, lastOut: string | null = null;
        for (const m of yMoves) {
          qty += Number(m.quantity);
          if (m.quantity > 0) {
            totalInQty += Number(m.quantity);
            totalInAmt += Number(m.amount);
            if (!lastIn || m.posting_date > lastIn) lastIn = m.posting_date;
          } else if (m.quantity < 0) {
            issuedQty += Math.abs(Number(m.quantity));
            if (!lastOut || m.posting_date > lastOut) lastOut = m.posting_date;
          }
        }
        if (totalInQty === 0) continue; // Must have been received this year
        const unitPrice = totalInQty > 0 ? Math.abs(totalInAmt / totalInQty) : 0;
        const totalValue = qty * unitPrice;

        // Bucket based on lastOut (or lastIn if never issued)
        const ref = lastOut ? new Date(lastOut) : (lastIn ? new Date(lastIn) : null);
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
          currentQty: qty,
          issuedQty,
          lastIn, lastOut,
          unitPrice,
          totalValue,
          bucket,
          year,
        });
      }
    }
    return result;
  }, [moves]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rowsAll.filter((r) => {
      if (r.bucket === "active") return false; // Only stagnant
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
    const s = { total: 0, totalQty: 0, totalValue: 0, c3: 0, c6: 0, cy: 0 };
    for (const r of filtered) {
      s.total++;
      s.totalQty += r.currentQty;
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
          { label: "تحديث", icon: RefreshCw, onClick: refresh },
          {
            label: "تصدير Excel",
            icon: Download,
            onClick: () => {
              const out = filtered.map((r) => ({
                "السنة": r.year,
                "كود الصنف": r.material_number,
                "اسم الصنف": r.material_name,
                "الكمية الحالية": r.currentQty,
                "الكمية المسحوبة بنفس السنة": r.issuedQty,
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
        ]}
      />

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 sm:gap-4 mb-6">
          <StatCard icon={Package} label="إجمالي الأصناف الراكدة" value={fmtNum(stats.total)} color="text-primary"
            onClick={() => { setBucketFilter("all"); setYearFilter("all"); setQ(""); }}
            active={bucketFilter === "all" && yearFilter === "all" && !q} />
          <StatCard icon={TrendingDown} label="إجمالي الكميات" value={fmtNum(stats.totalQty)} color="text-blue-600"
            onClick={() => { setBucketFilter("all"); setYearFilter("all"); }} />
          <StatCard icon={DollarSign} label="إجمالي القيمة" value={fmtNum(stats.totalValue)} color="text-green-600"
            onClick={() => { setBucketFilter("all"); setYearFilter("all"); }} />
          <StatCard icon={Calendar} label="ركود > 3 أشهر" value={fmtNum(stats.c3)} color="text-amber-600" onClick={() => setBucketFilter(bucketFilter === "3m" ? "all" : "3m")} active={bucketFilter === "3m"} />
          <StatCard icon={Calendar} label="ركود > 6 أشهر" value={fmtNum(stats.c6)} color="text-orange-600" onClick={() => setBucketFilter(bucketFilter === "6m" ? "all" : "6m")} active={bucketFilter === "6m"} />
          <StatCard icon={AlertTriangle} label="ركود > سنة" value={fmtNum(stats.cy)} color="text-red-600" onClick={() => setBucketFilter(bucketFilter === "year" ? "all" : "year")} active={bucketFilter === "year"} />
        </div>

        {/* Active filters bar */}
        {(bucketFilter !== "all" || yearFilter !== "all" || q) && (
          <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
            <span className="text-muted-foreground">تصفية نشطة:</span>
            {bucketFilter !== "all" && (
              <button onClick={() => setBucketFilter("all")} className={`px-2.5 py-1 rounded-full font-bold ${bucketClass(bucketFilter as any)} hover:opacity-80`}>
                {bucketLabel(bucketFilter as any)} ✕
              </button>
            )}
            {yearFilter !== "all" && (
              <button onClick={() => setYearFilter("all")} className="px-2.5 py-1 rounded-full font-bold bg-primary/10 text-primary hover:bg-primary/20">
                سنة {yearFilter} ✕
              </button>
            )}
            {q && (
              <button onClick={() => setQ("")} className="px-2.5 py-1 rounded-full font-bold bg-muted text-foreground hover:bg-muted/70">
                بحث: {q} ✕
              </button>
            )}
            <button onClick={() => { setBucketFilter("all"); setYearFilter("all"); setQ(""); }} className="px-2.5 py-1 rounded-full font-bold bg-destructive/10 text-destructive hover:bg-destructive/20">
              مسح الكل
            </button>
          </div>
        )}

        {/* Filters */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
          <div className="relative md:col-span-2">
            <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث برقم أو اسم الصنف..."
              className="w-full pr-12 pl-4 py-3 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring text-right" />
          </div>
          <select value={yearFilter} onChange={(e) => setYearFilter(e.target.value)} className="px-4 py-3 bg-card border border-input rounded-xl text-right cursor-pointer">
            <option value="all">كل السنوات</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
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
            <p className="text-muted-foreground">لا توجد أصناف راكدة مطابقة للتصفية</p>
          </div>
        ) : (
          byYearGroups.map(([year, list]) => {
            const yQty = list.reduce((s, r) => s + r.currentQty, 0);
            const yVal = list.reduce((s, r) => s + r.totalValue, 0);
            const yIssued = list.reduce((s, r) => s + r.issuedQty, 0);
            return (
              <section key={year} className="mb-8">
                <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setYearFilter(yearFilter === String(year) ? "all" : String(year))}
                    className={`text-lg sm:text-xl font-bold flex items-center gap-2 px-3 py-1.5 rounded-lg transition-colors cursor-pointer hover:bg-muted ${yearFilter === String(year) ? "bg-primary/10 text-primary ring-1 ring-primary/40" : ""}`}
                    title="اضغط لتصفية هذه السنة"
                  >
                    <Calendar className="w-5 h-5 text-orange-600" />
                    سنة {year}
                    <span className="text-sm font-normal text-muted-foreground">— {list.length} صنف</span>
                  </button>
                  <div className="text-xs sm:text-sm text-muted-foreground flex gap-3 flex-wrap">
                    <span>الكمية: <b className="text-foreground">{fmtNum(yQty)}</b></span>
                    <button
                      type="button"
                      onClick={() => setYearFilter(yearFilter === String(year) ? "all" : String(year))}
                      className="hover:underline cursor-pointer"
                      title="اضغط لتصفية هذه السنة"
                    >
                      المسحوب بنفس السنة: <b className="text-blue-600 dark:text-blue-400">{fmtNum(yIssued)}</b>
                    </button>
                    <span>القيمة: <b className="text-foreground">{fmtNum(yVal)}</b></span>
                  </div>
                </div>
                <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-right">
                      <thead className="bg-muted/60">
                        <tr className="text-xs font-bold text-muted-foreground">
                          <th className="px-3 py-3">كود الصنف</th>
                          <th className="px-3 py-3">اسم الصنف</th>
                          <th className="px-3 py-3">الكمية</th>
                          <th className="px-3 py-3">المسحوب بنفس السنة</th>
                          <th className="px-3 py-3">آخر توريد</th>
                          <th className="px-3 py-3">آخر صرف</th>
                          <th className="px-3 py-3">سعر الوحدة</th>
                          <th className="px-3 py-3">القيمة الإجمالية</th>
                          <th className="px-3 py-3">فترة الركود</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((r, idx) => (
                          <tr key={`${r.material_number}-${r.year}-${idx}`} className="border-t border-border hover:bg-muted/40 cursor-pointer" onClick={() => setQ(r.material_number)} title="اضغط لتصفية هذا الصنف">
                            <td className="px-3 py-2.5 font-mono text-xs">
                              <button type="button" onClick={(e) => { e.stopPropagation(); setQ(r.material_number); }} className="hover:underline text-primary">
                                {r.material_number}
                              </button>
                            </td>
                            <td className="px-3 py-2.5 text-xs line-clamp-1 max-w-[260px]">{r.material_name || "-"}</td>
                            <td className="px-3 py-2.5 text-center font-semibold">{fmtNum(r.currentQty)}</td>
                            <td className="px-3 py-2.5 text-center">
                              {r.issuedQty > 0 ? (
                                <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); setYearFilter(yearFilter === String(r.year) ? "all" : String(r.year)); setQ(r.material_number); }}
                                  className="inline-block px-2 py-0.5 rounded-md text-xs font-bold bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 hover:opacity-80 cursor-pointer"
                                  title="اضغط لعرض حركات هذا الصنف في نفس السنة"
                                >
                                  {fmtNum(r.issuedQty)}
                                </button>
                              ) : (
                                <span className="text-muted-foreground text-xs">0</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-xs text-muted-foreground whitespace-nowrap" dir="ltr">{fmtDate(r.lastIn)}</td>
                            <td className="px-3 py-2.5 text-xs text-muted-foreground whitespace-nowrap" dir="ltr">{fmtDate(r.lastOut)}</td>
                            <td className="px-3 py-2.5 text-center text-xs">{fmtNum(r.unitPrice)}</td>
                            <td className="px-3 py-2.5 text-center font-semibold text-xs">{fmtNum(r.totalValue)}</td>
                            <td className="px-3 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setBucketFilter(bucketFilter === r.bucket ? "all" : (r.bucket as any)); }}
                                className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold cursor-pointer hover:opacity-80 transition-opacity ${bucketClass(r.bucket)} ${bucketFilter === r.bucket ? "ring-2 ring-primary/40" : ""}`}
                                title="اضغط لتصفية حسب فترة الركود"
                              >
                                {bucketLabel(r.bucket)}
                              </button>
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
