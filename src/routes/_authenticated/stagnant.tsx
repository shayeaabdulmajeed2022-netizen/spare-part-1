import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { Lock, Upload, Download, RefreshCw, Search, AlertTriangle, Package, DollarSign, Calendar, TrendingDown, TrendingUp, ShieldCheck, Trash2, History as HistoryIcon, BarChart3, LayoutDashboard, ClipboardList, Activity } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import { supabase } from "@/lib/department-client";
import { cachedRead } from "@/lib/parts-db";
import { exportToExcel } from "@/lib/export-excel";
import { toast } from "sonner";
import { PermissionGate } from "@/components/parts/NoAccess";
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
  PieChart, Pie, Cell, Legend, LineChart, Line, Area, AreaChart,
} from "recharts";

export const Route = createFileRoute("/_authenticated/stagnant")({
  head: () => ({
    meta: [
      { title: "الأصناف التي لم تُصرف — تحليل الركود" },
      { name: "description", content: "تحليل الأصناف الراكدة، لوحة معلومات، وخطة صرف 3 و 6 أشهر بناءً على معدلات الاستهلاك." },
      { property: "og:title", content: "الأصناف التي لم تُصرف — تحليل الركود" },
      { property: "og:description", content: "تحليل الأصناف الراكدة، لوحة معلومات، وخطة صرف 3 و 6 أشهر بناءً على معدلات الاستهلاك." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <PermissionGate permission="unissued_items_view">
      <StagnantPage />
    </PermissionGate>
  ),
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
  import_year?: number | null;
};

type StagnantRow = {
  material_number: string;
  material_name: string;
  suppliedQty: number;
  withdrawnQty: number;
  remainingQty: number;
  lastSupplyQty: number;
  lastIn: string | null;
  lastOut: string | null;
  unitPrice: number;
  suppliedValue: number;
  withdrawnValue: number;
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
const BUCKET_COLORS = { "3m": "#f59e0b", "6m": "#f97316", "year": "#dc2626", "active": "#10b981" };

function StagnantContent() {
  const [moves, setMoves] = useState<Movement[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [yearDialog, setYearDialog] = useState<null | "excel" | "history">(null);
  const [importYear, setImportYear] = useState<string>("");
  const fileRef = useRef<HTMLInputElement>(null);
  const yearOptions = useMemo(() => { const c = new Date().getFullYear(); return Array.from({ length: 16 }, (_, i) => c + 1 - i); }, []);
  function confirmYear() {
    const y = parseInt(importYear, 10);
    if (!y) { toast.error("اختر السنة أولاً"); return; }
    const kind = yearDialog; setYearDialog(null);
    if (kind === "excel") fileRef.current?.click();
    else if (kind === "history") handleImportFromHistory(y);
  }
  const [q, setQ] = useState("");
  const [yearFilter, setYearFilter] = useState<string>("all");
  const [monthFilter, setMonthFilter] = useState<string>("all");
  const [bucketFilter, setBucketFilter] = useState<"all" | "year" | "6m" | "3m">("all");
  const [tab, setTab] = useState<"report" | "dashboard" | "planning">("report");

  async function refresh() {
    setLoading(true);
    try {
      const all = await cachedRead<Movement>("stagnant_items_movements", async () => {
      const all: Movement[] = [];
      let from = 0;
      const size = 1000;
      while (true) {
        const { data, error } = await supabase
          .from("stagnant_items_movements")
          .select("id,material_number,material_name,posting_date,quantity,amount,import_year")
          .order("posting_date", { ascending: false })
          .range(from, from + size - 1);
        if (error) throw error;
        if (!data || data.length === 0) break;
        all.push(...(data as any));
        if (data.length < size) break;
        from += size;
      }
      return all;
      });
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

  async function handleDeleteYear() {
    const y = yearFilter;
    if (y === "all") return;
    if (!confirm(`هل أنت متأكد من حذف جميع حركات سنة ${y}؟ لا يمكن التراجع.`)) return;
    try {
      const { error } = await supabase.from("stagnant_items_movements").delete().eq("import_year", Number(y));
      if (error) throw error;
      const { error: e2 } = await supabase.from("stagnant_items_movements").delete().is("import_year", null)
        .gte("posting_date", `${y}-01-01`).lte("posting_date", `${y}-12-31`);
      if (e2) throw e2;
      toast.success(`تم حذف بيانات سنة ${y}`);
      setYearFilter("all");
      await refresh();
    } catch (err: any) {
      toast.error("فشل الحذف: " + err.message);
    }
  }

  async function handleImportFromHistory(year: number) {
    if (!confirm(`سيتم استيراد حركات HISTORY وحفظها تحت سنة ${year} (ستُستبدل بيانات سنة ${year} فقط). متابعة؟`)) return;
    setImporting(true);
    try {
      const all: any[] = [];
      let from = 0;
      const size = 1000;
      while (true) {
        const { data, error } = await supabase
          .from("stagnant_movements")
          .select("material_number,material_name,posting_date,quantity,amount,row_hash")
          .gte("posting_date", `${year}-01-01`).lte("posting_date", `${year}-12-31`)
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
        .insert({ filename: `HISTORY-${year}`, rows_count: all.length })
        .select().single();

      await supabase.from("stagnant_items_movements").delete().eq("import_year", year);
      await supabase.from("stagnant_items_movements").delete().is("import_year", null)
        .gte("posting_date", `${year}-01-01`).lte("posting_date", `${year}-12-31`);

      const records = all.map((r: any, i: number) => ({
        material_number: r.material_number,
        material_name: r.material_name,
        posting_date: r.posting_date,
        quantity: r.quantity,
        amount: r.amount,
        row_hash: `${r.row_hash}-${year}-${i}`,
        import_id: imp?.id ?? null,
        import_year: year,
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
      toast.success(`تم استيراد ${inserted} حركة من HISTORY تحت سنة ${year}`);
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
    const year = parseInt(importYear, 10);
    if (!year) { toast.error("اختر السنة أولاً"); return; }
    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array", cellDates: false });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: "" });
      if (rows.length === 0) { toast.error("الملف فارغ"); return; }

      const { data: imp, error: impErr } = await supabase
        .from("stagnant_imports")
        .insert({ filename: `${file.name} (${year})`, rows_count: rows.length })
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

      const records: { material_number: string; material_name: string | null; posting_date: string; quantity: number; amount: number; row_hash: string; import_id: number; import_year: number }[] = [];
      let skipped = 0;
      let otherYears = 0;
      for (const r of rows) {
        const mat = String(r[kMat] ?? "").trim();
        const date = parseExcelDate(r[kDate]);
        const qty = toNumber(r[kQty]);
        if (!mat || !date) { skipped++; continue; }
        if (!date.startsWith(`${year}-`)) { otherYears++; continue; }
        const amt = kAmt ? toNumber(r[kAmt]) : 0;
        const desc = kDesc ? String(r[kDesc] ?? "").trim() : "";
        const hash = await sha1(`${year}|${mat}|${date}|${qty}|${amt}|${desc}`);
        records.push({
          material_number: mat,
          material_name: desc || null,
          posting_date: date,
          quantity: qty,
          amount: amt,
          row_hash: hash,
          import_id: imp.id,
          import_year: year,
        });
      }

      let inserted = 0;
      const chunk = 500;
      for (let i = 0; i < records.length; i += chunk) {
        const slice = records.slice(i, i + chunk);
        const { error, count } = await supabase
          .from("stagnant_items_movements")
          .upsert(slice, { onConflict: "department_id,row_hash", ignoreDuplicates: true, count: "exact" });
        if (error) throw error;
        inserted += count ?? 0;
      }

      await supabase
        .from("stagnant_imports")
        .update({ rows_inserted: inserted, rows_skipped: rows.length - inserted })
        .eq("id", imp.id);

      toast.success(`سنة ${year} — تم الاستيراد: ${inserted} حركة جديدة، ${otherYears} من سنوات أخرى تم تجاهلها، ${rows.length - inserted - otherYears} متكررة/خاطئة`);
      await refresh();
    } catch (err: any) {
      toast.error("فشل الاستيراد: " + err.message);
    } finally {
      setImporting(false);
    }
  }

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
        const y = m.import_year ?? new Date(m.posting_date).getUTCFullYear();
        if (!byYear.has(y)) byYear.set(y, []);
        byYear.get(y)!.push(m);
      }
      const name = list.find((m) => m.material_name)?.material_name ?? "";

      for (const [year, yMoves] of byYear) {
        let suppliedQty = 0, withdrawnQty = 0, totalInAmt = 0, totalOutAmt = 0;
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
            totalOutAmt += Math.abs(Number(m.amount));
            if (!lastOut || m.posting_date > lastOut) lastOut = m.posting_date;
          }
        }
        if (suppliedQty === 0) continue;
        const remainingQty = suppliedQty - withdrawnQty;
        if (remainingQty <= 0) continue;
        const unitPrice = suppliedQty > 0 ? Math.abs(totalInAmt / suppliedQty) : 0;
        const suppliedValue = Math.abs(totalInAmt);
        const withdrawnValue = totalOutAmt || withdrawnQty * unitPrice;
        const totalValue = remainingQty * unitPrice;

        const now = new Date();
        const endOfYear = new Date(year + 1, 0, 1);
        const refDate = endOfYear > now ? now : endOfYear;
        const d90 = new Date(refDate.getTime() - 90 * 86400000);
        const d180 = new Date(refDate.getTime() - 180 * 86400000);
        const d365 = new Date(refDate.getTime() - 365 * 86400000);

        const ref = lastIn ? new Date(lastIn) : null;
        let bucket: StagnantRow["bucket"] = "active";
        if (ref) {
          if (ref < d365) bucket = "year";
          else if (ref < d180) bucket = "6m";
          else if (ref < d90) bucket = "3m";
          else bucket = "active";
        }

        result.push({
          material_number: mat, material_name: name,
          suppliedQty, withdrawnQty, remainingQty, lastSupplyQty,
          lastIn, lastOut, unitPrice,
          suppliedValue, withdrawnValue, totalValue,
          bucket, year,
        });
      }
    }
    return result;
  }, [movesFilteredByMonth]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rowsAll.filter((r) => {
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
    const s = { total: 0, totalSupplied: 0, totalWithdrawn: 0, totalRemaining: 0,
      suppliedValue: 0, withdrawnValue: 0, totalValue: 0, c3: 0, c6: 0, cy: 0 };
    for (const r of filtered) {
      s.total++;
      s.totalSupplied += r.suppliedQty;
      s.totalWithdrawn += r.withdrawnQty;
      s.totalRemaining += r.remainingQty;
      s.suppliedValue += r.suppliedValue;
      s.withdrawnValue += r.withdrawnValue;
      s.totalValue += r.totalValue;
      if (r.bucket === "3m") s.c3++;
      else if (r.bucket === "6m") s.c6++;
      else if (r.bucket === "year") s.cy++;
    }
    return s;
  }, [filtered]);

  // Chart data
  const bucketDist = useMemo(() => {
    const map: Record<string, { qty: number; value: number; count: number }> = {
      "3m": { qty: 0, value: 0, count: 0 },
      "6m": { qty: 0, value: 0, count: 0 },
      "year": { qty: 0, value: 0, count: 0 },
      "active": { qty: 0, value: 0, count: 0 },
    };
    for (const r of filtered) {
      map[r.bucket].qty += r.remainingQty;
      map[r.bucket].value += r.totalValue;
      map[r.bucket].count += 1;
    }
    return [
      { name: "أكثر من 3 أشهر", key: "3m", ...map["3m"], color: BUCKET_COLORS["3m"] },
      { name: "أكثر من 6 أشهر", key: "6m", ...map["6m"], color: BUCKET_COLORS["6m"] },
      { name: "أكثر من سنة", key: "year", ...map["year"], color: BUCKET_COLORS["year"] },
      { name: "نشط", key: "active", ...map["active"], color: BUCKET_COLORS["active"] },
    ];
  }, [filtered]);

  // Monthly movement (across all years) — supply vs withdraw
  const monthlyFlow = useMemo(() => {
    const map = new Map<string, { supply: number; withdraw: number; supplyVal: number; withdrawVal: number }>();
    for (const m of moves) {
      const d = new Date(m.posting_date);
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      if (!map.has(key)) map.set(key, { supply: 0, withdraw: 0, supplyVal: 0, withdrawVal: 0 });
      const b = map.get(key)!;
      const q = Number(m.quantity);
      if (q > 0) { b.supply += q; b.supplyVal += Math.abs(Number(m.amount)); }
      else if (q < 0) { b.withdraw += Math.abs(q); b.withdrawVal += Math.abs(Number(m.amount)); }
    }
    return Array.from(map.entries()).sort((a,b) => a[0].localeCompare(b[0])).map(([k, v]) => ({ month: k, ...v }));
  }, [moves]);

  // Top 10 stagnant by value
  const top10 = useMemo(() => {
    return [...filtered].sort((a, b) => b.totalValue - a.totalValue).slice(0, 10)
      .map((r) => ({ name: r.material_number, value: r.totalValue, qty: r.remainingQty }));
  }, [filtered]);

  // Planning — consumption rate per material across ALL history
  type Plan = {
    material_number: string;
    material_name: string;
    remainingQty: number;
    unitPrice: number;
    remainingValue: number;
    monthsHistory: number;
    monthlyRate: number;
    monthsCoverage: number;
    need3m: number;
    need6m: number;
    action3: "فائض" | "كافٍ" | "شراء" | "راكد";
  };
  const planning = useMemo<Plan[]>(() => {
    const byMat = new Map<string, Movement[]>();
    for (const m of moves) {
      if (!byMat.has(m.material_number)) byMat.set(m.material_number, []);
      byMat.get(m.material_number)!.push(m);
    }
    const now = new Date();
    const plans: Plan[] = [];
    for (const [mat, list] of byMat) {
      let supplied = 0, withdrawn = 0, totalInAmt = 0;
      let firstDate: Date | null = null;
      const name = list.find((m) => m.material_name)?.material_name ?? "";
      for (const m of list) {
        const q = Number(m.quantity);
        if (q > 0) { supplied += q; totalInAmt += Number(m.amount); }
        else if (q < 0) withdrawn += Math.abs(q);
        const d = new Date(m.posting_date);
        if (!firstDate || d < firstDate) firstDate = d;
      }
      const remainingQty = supplied - withdrawn;
      if (remainingQty <= 0 && withdrawn === 0) continue;
      const unitPrice = supplied > 0 ? Math.abs(totalInAmt / supplied) : 0;
      const monthsHistory = firstDate ? Math.max(1, (now.getTime() - firstDate.getTime()) / (30 * 86400000)) : 1;
      const monthlyRate = withdrawn / monthsHistory;
      const monthsCoverage = monthlyRate > 0 ? remainingQty / monthlyRate : Infinity;
      const need3m = Math.max(0, monthlyRate * 3 - remainingQty);
      const need6m = Math.max(0, monthlyRate * 6 - remainingQty);
      let action3: Plan["action3"];
      if (monthlyRate === 0) action3 = "راكد";
      else if (monthsCoverage > 6) action3 = "فائض";
      else if (monthsCoverage >= 3) action3 = "كافٍ";
      else action3 = "شراء";
      plans.push({
        material_number: mat, material_name: name,
        remainingQty, unitPrice, remainingValue: remainingQty * unitPrice,
        monthsHistory, monthlyRate, monthsCoverage, need3m, need6m, action3,
      });
    }
    return plans.sort((a, b) => b.remainingValue - a.remainingValue);
  }, [moves]);

  const planStats = useMemo(() => {
    const s = { toBuy3: 0, toBuy6: 0, stagnant: 0, surplus: 0, ok: 0, buy: 0, needValue3: 0, needValue6: 0 };
    for (const p of planning) {
      if (p.action3 === "راكد") s.stagnant++;
      else if (p.action3 === "فائض") s.surplus++;
      else if (p.action3 === "كافٍ") s.ok++;
      else s.buy++;
      s.toBuy3 += p.need3m;
      s.toBuy6 += p.need6m;
      s.needValue3 += p.need3m * p.unitPrice;
      s.needValue6 += p.need6m * p.unitPrice;
    }
    return s;
  }, [planning]);

  const planFilter = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return planning;
    return planning.filter((p) => p.material_number.toLowerCase().includes(s) || p.material_name.toLowerCase().includes(s));
  }, [planning, q]);

  function fmtDate(d: string | null) {
    if (!d) return "-";
    const x = new Date(d); return isNaN(x.getTime()) ? d : x.toLocaleDateString("en-GB");
  }
  function fmtNum(n: number) { return n.toLocaleString("en-US", { maximumFractionDigits: 2 }); }
  function fmtMoney(n: number) { return n.toLocaleString("en-US", { maximumFractionDigits: 0 }); }

  const bucketLabel = (b: StagnantRow["bucket"]) => b === "year" ? "أكثر من سنة" : b === "6m" ? "أكثر من 6 أشهر" : b === "3m" ? "أكثر من 3 أشهر" : "نشط";
  const bucketClass = (b: StagnantRow["bucket"]) => b === "year"
    ? "bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300"
    : b === "6m" ? "bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300"
    : b === "3m" ? "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300"
    : "bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300";

  const actionClass = (a: Plan["action3"]) => a === "شراء"
    ? "bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300"
    : a === "راكد" ? "bg-gray-200 dark:bg-gray-800 text-gray-700 dark:text-gray-300"
    : a === "فائض" ? "bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300"
    : "bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300";

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent" />
    </div>;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={handleImport} />
      {yearDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4" onClick={() => setYearDialog(null)}>
          <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-lg" dir="rtl" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-1 text-lg font-bold">{yearDialog === "excel" ? "استيراد Excel" : "استيراد من HISTORY"}</h3>
            <p className="mb-4 text-sm text-muted-foreground">اختر السنة التي ستُحفظ تحتها جميع الأصناف المستوردة.</p>
            <label className="mb-2 block text-sm font-medium">السنة</label>
            <select value={importYear} onChange={(e) => setImportYear(e.target.value)} className="mb-5 w-full rounded-xl border border-input bg-background px-4 py-3 text-right">
              <option value="">— اختر السنة —</option>
              {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <div className="flex gap-2">
              <button onClick={confirmYear} disabled={!importYear} className="flex-1 rounded-xl bg-primary px-4 py-3 font-semibold text-primary-foreground disabled:opacity-50">
                {yearDialog === "excel" ? "متابعة واختيار الملف" : "بدء الاستيراد"}
              </button>
              <button onClick={() => setYearDialog(null)} className="rounded-xl border border-input px-4 py-3">إلغاء</button>
            </div>
          </div>
        </div>
      )}
      <AppHeader
        title="الأصناف التي لم تُصرف"
        subtitle="تقرير شامل، لوحة معلومات، وخطة صرف للمخزون"
        accent="orange"
        actions={[
          {
            label: importing ? "جاري الاستيراد..." : "استيراد Excel",
            permission: "excel_import",
            icon: Upload,
            highlight: true,
            onClick: () => { if (!importing) setYearDialog("excel"); },
          },
          {
            label: importing ? "جاري التحميل..." : "استيراد من HISTORY",
            permission: "excel_import",
            icon: HistoryIcon,
            onClick: () => { if (!importing) setYearDialog("history"); },
          },
          { label: "تحديث", icon: RefreshCw, onClick: refresh },
          {
            label: "تصدير Excel",
            permission: "excel_export",
            icon: Download,
            onClick: () => {
              if (tab === "planning") {
                const out = planFilter.map((p) => ({
                  "كود الصنف": p.material_number,
                  "اسم الصنف": p.material_name,
                  "المتبقي": p.remainingQty,
                  "سعر الوحدة": p.unitPrice.toFixed(2),
                  "قيمة المتبقي": p.remainingValue.toFixed(2),
                  "معدل الاستهلاك الشهري": p.monthlyRate.toFixed(2),
                  "أشهر التغطية": isFinite(p.monthsCoverage) ? p.monthsCoverage.toFixed(1) : "∞",
                  "احتياج 3 أشهر": p.need3m.toFixed(0),
                  "احتياج 6 أشهر": p.need6m.toFixed(0),
                  "الإجراء": p.action3,
                }));
                if (!exportToExcel(out, "خطة-الصرف")) toast.error("لا توجد بيانات للتصدير");
                else toast.success(`تم تصدير ${out.length} صنف`);
                return;
              }
              const out = filtered.map((r) => ({
                "السنة": r.year,
                "كود الصنف": r.material_number,
                "اسم الصنف": r.material_name,
                "الكمية الموردة": r.suppliedQty,
                "الكمية المسحوبة": r.withdrawnQty,
                "الكمية المتبقية": r.remainingQty,
                "قيمة الموردة": r.suppliedValue.toFixed(2),
                "قيمة المسحوبة": r.withdrawnValue.toFixed(2),
                "قيمة المتبقي": r.totalValue.toFixed(2),
                "كمية آخر توريد": r.lastSupplyQty,
                "آخر توريد": fmtDate(r.lastIn),
                "آخر صرف": fmtDate(r.lastOut),
                "سعر الوحدة": r.unitPrice.toFixed(2),
                "فترة الركود": bucketLabel(r.bucket),
              }));
              if (!exportToExcel(out, "الأصناف-الراكدة")) toast.error("لا يوجد بيانات للتصدير");
              else toast.success(`تم تصدير ${out.length} صنف`);
            },
          },
          ...(yearFilter !== "all" ? [{ label: `حذف سنة ${yearFilter}`, icon: Trash2, onClick: handleDeleteYear, danger: true, permission: "excel_import" as const }] : []),
          { label: "مسح جميع البيانات", icon: Trash2, onClick: handleDeleteAll, danger: true, permission: "excel_import" },
        ]}
      />

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Tabs */}
        <div className="flex flex-wrap gap-2 mb-6 bg-card border border-border rounded-xl p-1.5 w-fit shadow-sm">
          <TabBtn active={tab === "report"} onClick={() => setTab("report")} icon={ClipboardList} label="التقرير الشامل" />
          <TabBtn active={tab === "dashboard"} onClick={() => setTab("dashboard")} icon={LayoutDashboard} label="لوحة المعلومات" />
          <TabBtn active={tab === "planning"} onClick={() => setTab("planning")} icon={Activity} label="خطة الصرف 3 و 6 أشهر" />
        </div>

        {/* Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 xl:grid-cols-8 gap-3 sm:gap-4 mb-6">
          <StatCard icon={Package} label="إجمالي الأصناف" value={fmtNum(stats.total)} color="text-primary" />
          <StatCard icon={TrendingUp} label="قيمة الموردة" value={fmtMoney(stats.suppliedValue)} color="text-blue-600" />
          <StatCard icon={TrendingDown} label="قيمة المسحوبة" value={fmtMoney(stats.withdrawnValue)} color="text-purple-600" />
          <StatCard icon={DollarSign} label="قيمة المتبقي" value={fmtMoney(stats.totalValue)} color="text-green-600" />
          <StatCard icon={Package} label="كمية المتبقي" value={fmtNum(stats.totalRemaining)} color="text-cyan-600" />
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
            <p className="text-sm text-muted-foreground mb-5">قم برفع ملف Excel أو استيراد من HISTORY لبدء التحليل</p>
          </div>
        ) : tab === "dashboard" ? (
          <DashboardView bucketDist={bucketDist} monthlyFlow={monthlyFlow} top10={top10} stats={stats} fmtNum={fmtNum} fmtMoney={fmtMoney} />
        ) : tab === "planning" ? (
          <PlanningView plans={planFilter} planStats={planStats} fmtNum={fmtNum} fmtMoney={fmtMoney} actionClass={actionClass} />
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
            const ySupV = list.reduce((s, r) => s + r.suppliedValue, 0);
            const yWithV = list.reduce((s, r) => s + r.withdrawnValue, 0);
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
                    <span>الموردة: <b className="text-blue-600">{fmtNum(ySup)}</b> (<b>{fmtMoney(ySupV)}</b>)</span>
                    <span>المسحوبة: <b className="text-purple-600">{fmtNum(yWith)}</b> (<b>{fmtMoney(yWithV)}</b>)</span>
                    <span>المتبقي: <b className="text-cyan-600">{fmtNum(yRem)}</b> (<b className="text-green-600">{fmtMoney(yVal)}</b>)</span>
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
                          <th className="px-3 py-3">قيمة الموردة</th>
                          <th className="px-3 py-3">قيمة المسحوبة</th>
                          <th className="px-3 py-3">قيمة المتبقي</th>
                          <th className="px-3 py-3">آخر توريد</th>
                          <th className="px-3 py-3">آخر صرف</th>
                          <th className="px-3 py-3">فترة الركود</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map((r, idx) => (
                          <tr key={`${r.material_number}-${r.year}-${idx}`} className="border-t border-border hover:bg-muted/40">
                            <td className="px-3 py-2.5 font-mono text-xs">{r.material_number}</td>
                            <td className="px-3 py-2.5 text-xs whitespace-normal break-words min-w-[260px]">{r.material_name || "-"}</td>
                            <td className="px-3 py-2.5 text-center font-semibold text-blue-600">{fmtNum(r.suppliedQty)}</td>
                            <td className="px-3 py-2.5 text-center font-semibold text-purple-600">{fmtNum(r.withdrawnQty)}</td>
                            <td className="px-3 py-2.5 text-center font-bold text-cyan-600">{fmtNum(r.remainingQty)}</td>
                            <td className="px-3 py-2.5 text-center text-xs text-blue-600">{fmtMoney(r.suppliedValue)}</td>
                            <td className="px-3 py-2.5 text-center text-xs text-purple-600">{fmtMoney(r.withdrawnValue)}</td>
                            <td className="px-3 py-2.5 text-center font-semibold text-xs text-green-600">{fmtMoney(r.totalValue)}</td>
                            <td className="px-3 py-2.5 text-xs text-muted-foreground whitespace-nowrap" dir="ltr">{fmtDate(r.lastIn)}</td>
                            <td className="px-3 py-2.5 text-xs text-muted-foreground whitespace-nowrap" dir="ltr">{fmtDate(r.lastOut)}</td>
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

function TabBtn({ active, onClick, icon: Icon, label }: { active: boolean; onClick: () => void; icon: any; label: string }) {
  return (
    <button onClick={onClick}
      className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-bold transition-all ${active ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:bg-muted"}`}>
      <Icon className="w-4 h-4" />
      {label}
    </button>
  );
}

function DashboardView({ bucketDist, monthlyFlow, top10, stats, fmtNum, fmtMoney }: any) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ChartCard title="توزيع القيمة حسب فترة الركود" icon={BarChart3}>
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie data={bucketDist.filter((b: any) => b.value > 0)} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={95} label={(e: any) => fmtMoney(e.value)}>
                {bucketDist.map((b: any, i: number) => <Cell key={i} fill={b.color} />)}
              </Pie>
              <Tooltip formatter={(v: any) => fmtMoney(Number(v))} />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title="عدد الأصناف حسب فترة الركود" icon={BarChart3}>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={bucketDist}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip />
              <Bar dataKey="count" name="عدد الأصناف" radius={[6, 6, 0, 0]}>
                {bucketDist.map((b: any, i: number) => <Cell key={i} fill={b.color} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <ChartCard title="حركة التوريد مقابل الصرف عبر الأشهر" icon={Activity}>
        <ResponsiveContainer width="100%" height={320}>
          <AreaChart data={monthlyFlow}>
            <defs>
              <linearGradient id="gSupply" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#3b82f6" stopOpacity={0.6}/><stop offset="95%" stopColor="#3b82f6" stopOpacity={0}/></linearGradient>
              <linearGradient id="gWith" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#a855f7" stopOpacity={0.6}/><stop offset="95%" stopColor="#a855f7" stopOpacity={0}/></linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis dataKey="month" tick={{ fontSize: 10 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v: any) => fmtNum(Number(v))} />
            <Legend />
            <Area type="monotone" dataKey="supply" name="الموردة" stroke="#3b82f6" fill="url(#gSupply)" strokeWidth={2} />
            <Area type="monotone" dataKey="withdraw" name="المسحوبة" stroke="#a855f7" fill="url(#gWith)" strokeWidth={2} />
          </AreaChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="أعلى 10 أصناف قيمةً في المخزون الراكد" icon={AlertTriangle}>
        <ResponsiveContainer width="100%" height={360}>
          <BarChart data={top10} layout="vertical" margin={{ left: 60 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
            <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={(v) => fmtMoney(v)} />
            <YAxis type="category" dataKey="name" tick={{ fontSize: 10 }} width={100} />
            <Tooltip formatter={(v: any) => fmtMoney(Number(v))} />
            <Bar dataKey="value" name="القيمة" fill="#f97316" radius={[0, 6, 6, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <div className="bg-gradient-to-br from-orange-50 to-red-50 dark:from-orange-950/30 dark:to-red-950/30 border border-orange-200 dark:border-orange-900 rounded-xl p-6">
        <h3 className="font-bold text-lg mb-3 flex items-center gap-2"><AlertTriangle className="w-5 h-5 text-orange-600" /> ملخص تنفيذي</h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
          <div><span className="text-muted-foreground">إجمالي القيمة المجمّدة:</span> <b className="text-red-600 text-lg">{fmtMoney(stats.totalValue)}</b></div>
          <div><span className="text-muted-foreground">نسبة الصرف من الموردة:</span> <b className="text-purple-600 text-lg">{stats.totalSupplied > 0 ? ((stats.totalWithdrawn / stats.totalSupplied) * 100).toFixed(1) : 0}%</b></div>
          <div><span className="text-muted-foreground">نسبة الركود ({">"} سنة):</span> <b className="text-red-600 text-lg">{stats.total > 0 ? ((stats.cy / stats.total) * 100).toFixed(1) : 0}%</b></div>
        </div>
      </div>
    </div>
  );
}

function PlanningView({ plans, planStats, fmtNum, fmtMoney, actionClass }: any) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-gradient-to-br from-red-500 to-red-600 text-white rounded-xl p-5 shadow-lg">
          <div className="text-xs opacity-90">أصناف تحتاج شراء</div>
          <div className="text-3xl font-bold mt-1">{fmtNum(planStats.buy)}</div>
          <div className="text-xs opacity-80 mt-1">تغطية أقل من 3 أشهر</div>
        </div>
        <div className="bg-gradient-to-br from-green-500 to-emerald-600 text-white rounded-xl p-5 shadow-lg">
          <div className="text-xs opacity-90">أصناف كافية</div>
          <div className="text-3xl font-bold mt-1">{fmtNum(planStats.ok)}</div>
          <div className="text-xs opacity-80 mt-1">تغطية 3-6 أشهر</div>
        </div>
        <div className="bg-gradient-to-br from-blue-500 to-cyan-600 text-white rounded-xl p-5 shadow-lg">
          <div className="text-xs opacity-90">أصناف فائضة</div>
          <div className="text-3xl font-bold mt-1">{fmtNum(planStats.surplus)}</div>
          <div className="text-xs opacity-80 mt-1">تغطية أكثر من 6 أشهر</div>
        </div>
        <div className="bg-gradient-to-br from-gray-500 to-gray-700 text-white rounded-xl p-5 shadow-lg">
          <div className="text-xs opacity-90">أصناف راكدة</div>
          <div className="text-3xl font-bold mt-1">{fmtNum(planStats.stagnant)}</div>
          <div className="text-xs opacity-80 mt-1">لا يوجد استهلاك</div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-card border border-border rounded-xl p-5">
          <div className="flex items-center gap-2 mb-2"><Calendar className="w-5 h-5 text-amber-600" /><h4 className="font-bold">خطة 3 أشهر</h4></div>
          <div className="grid grid-cols-2 gap-3 mt-3">
            <div><div className="text-xs text-muted-foreground">إجمالي الاحتياج</div><div className="text-2xl font-bold text-amber-600">{fmtNum(planStats.toBuy3)}</div></div>
            <div><div className="text-xs text-muted-foreground">قيمة الاحتياج</div><div className="text-2xl font-bold text-amber-600">{fmtMoney(planStats.needValue3)}</div></div>
          </div>
        </div>
        <div className="bg-card border border-border rounded-xl p-5">
          <div className="flex items-center gap-2 mb-2"><Calendar className="w-5 h-5 text-orange-600" /><h4 className="font-bold">خطة 6 أشهر</h4></div>
          <div className="grid grid-cols-2 gap-3 mt-3">
            <div><div className="text-xs text-muted-foreground">إجمالي الاحتياج</div><div className="text-2xl font-bold text-orange-600">{fmtNum(planStats.toBuy6)}</div></div>
            <div><div className="text-xs text-muted-foreground">قيمة الاحتياج</div><div className="text-2xl font-bold text-orange-600">{fmtMoney(planStats.needValue6)}</div></div>
          </div>
        </div>
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-sm">
        <div className="px-4 py-3 border-b border-border bg-muted/40">
          <h3 className="font-bold flex items-center gap-2"><ClipboardList className="w-5 h-5" /> خطة الصرف حسب معدل الاستهلاك — {plans.length} صنف</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="bg-muted/60">
              <tr className="text-xs font-bold text-muted-foreground">
                <th className="px-3 py-3">كود الصنف</th>
                <th className="px-3 py-3">اسم الصنف</th>
                <th className="px-3 py-3">المتبقي</th>
                <th className="px-3 py-3">قيمة المتبقي</th>
                <th className="px-3 py-3">معدل شهري</th>
                <th className="px-3 py-3">أشهر التغطية</th>
                <th className="px-3 py-3">احتياج 3 أشهر</th>
                <th className="px-3 py-3">احتياج 6 أشهر</th>
                <th className="px-3 py-3">الإجراء</th>
              </tr>
            </thead>
            <tbody>
              {plans.map((p: any, idx: number) => (
                <tr key={`${p.material_number}-${idx}`} className="border-t border-border hover:bg-muted/40">
                  <td className="px-3 py-2.5 font-mono text-xs">{p.material_number}</td>
                  <td className="px-3 py-2.5 text-xs whitespace-normal break-words min-w-[260px]">{p.material_name || "-"}</td>
                  <td className="px-3 py-2.5 text-center font-bold text-cyan-600">{fmtNum(p.remainingQty)}</td>
                  <td className="px-3 py-2.5 text-center text-xs text-green-600 font-semibold">{fmtMoney(p.remainingValue)}</td>
                  <td className="px-3 py-2.5 text-center text-xs">{fmtNum(p.monthlyRate)}</td>
                  <td className="px-3 py-2.5 text-center text-xs font-semibold">{isFinite(p.monthsCoverage) ? p.monthsCoverage.toFixed(1) : "∞"}</td>
                  <td className="px-3 py-2.5 text-center text-xs font-bold text-amber-600">{p.need3m > 0 ? fmtNum(p.need3m) : "-"}</td>
                  <td className="px-3 py-2.5 text-center text-xs font-bold text-orange-600">{p.need6m > 0 ? fmtNum(p.need6m) : "-"}</td>
                  <td className="px-3 py-2.5 text-center">
                    <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${actionClass(p.action3)}`}>{p.action3}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function ChartCard({ title, icon: Icon, children }: { title: string; icon: any; children: React.ReactNode }) {
  return (
    <div className="bg-card border border-border rounded-xl p-4 sm:p-5 shadow-sm">
      <h3 className="font-bold mb-3 flex items-center gap-2 text-sm sm:text-base"><Icon className="w-4 h-4 text-primary" /> {title}</h3>
      {children}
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
