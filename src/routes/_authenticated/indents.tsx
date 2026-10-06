import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Search, FileText, Trash2, Upload, Edit, X, Image as ImageIcon, Menu, ChevronDown, Plus, LayoutGrid, List, PackageCheck, Truck, Undo2 } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { AppHeader } from "@/components/parts/AppHeader";
import { ProgressOverlay } from "@/components/parts/ProgressOverlay";
import { supabase } from "@/integrations/supabase/client";
import { mutateOrQueue } from "@/lib/offline-queue";
import { type Indent, imageUrl, listIndents, listMaterials, uploadFile } from "@/lib/parts-db";
import { toast } from "sonner";
import { PermissionGate } from "@/components/parts/NoAccess";

export const Route = createFileRoute("/_authenticated/indents")({
  head: () => ({
    meta: [
      { title: "الإندنتات — قطع الغيار" },
      { name: "description", content: "إدارة طلبات الإندنت مع استيراد Excel ورفع الصور." },
      { property: "og:title", content: "الإندنتات — قطع الغيار" },
      { property: "og:description", content: "إدارة طلبات الإندنت مع استيراد Excel ورفع الصور." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <PermissionGate permission="indents_view">
      <IndentsPage />
    </PermissionGate>
  ),
});

const EMPTY: Omit<Indent, "id" | "created_at" | "updated_at"> = {
  indent_no: "",
  ordered_date: null,
  code: null,
  description: null,
  name_of_materials: null,
  quantity_no: 0,
  sp: null,
  pr: null,
  status: null,
  note: null,
  images: [],
};

function formatDate(dateStr: string | null) {
  if (!dateStr) return "-";
  const num = parseFloat(dateStr);
  if (!isNaN(num) && num > 40000 && num < 60000) {
    const d = new Date(new Date(1899, 11, 30).getTime() + num * 86400000);
    return d.toLocaleDateString("en-GB");
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString("en-GB");
}

type SupplyStatus = "partial" | "complete" | "over";
const SUPPLY_LABEL: Record<SupplyStatus, string> = { partial: "توريد جزئي", complete: "مكتمل", over: "توريد زائد" };
const SUPPLY_CLS: Record<SupplyStatus, string> = {
  partial: "bg-warning/15 text-warning-foreground border-warning/40",
  complete: "bg-success/15 text-success border-success/40",
  over: "bg-primary/15 text-primary border-primary/40",
};
function statusFor(requested: number, supplied: number): SupplyStatus {
  if (requested > 0 && supplied > requested) return "over";
  if (supplied >= requested) return "complete";
  return "partial";
}

type MatInfo = { qty: number; name: string; mfr: string | null; at: string | null; loc: string | null; desc: string | null };

function NoteEditor({ value, onSave }: { value?: string | null; onSave: (v: string) => void }) {
  const [v, setV] = useState(value || "");
  useEffect(() => { setV(value || ""); }, [value]);
  const dirty = (value || "") !== v;
  return (
    <div className="flex gap-1 items-start">
      <textarea value={v} onChange={(e) => setV(e.target.value)} rows={2} placeholder="ملاحظة (مثال: بانتظار عرض السعر)"
        className="flex-1 min-w-0 text-xs rounded-lg border border-input bg-background p-1.5 resize-y" />
      <button disabled={!dirty} onClick={() => onSave(v)} className="px-2 py-1.5 text-xs rounded-lg bg-primary text-primary-foreground font-semibold disabled:opacity-40">حفظ</button>
    </div>
  );
}

function IndentsPage() {
  const { profile } = useAuth();
  const [tab, setTab] = useState<"active" | "supply">("active");
  const [indents, setIndents] = useState<Indent[]>([]);
  const [materialImages, setMaterialImages] = useState<Record<string, string[]>>({});
  const [materialInfo, setMaterialInfo] = useState<Record<string, MatInfo>>({});
  const [supplyView, setSupplyView] = useState<"grid" | "list">("grid");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterSP, setFilterSP] = useState("");
  const [editing, setEditing] = useState<Indent | null>(null);
  const [creating, setCreating] = useState(false);
  
  const [progress, setProgress] = useState<{ label: string; current: number; total: number } | null>(null);
  const [view, setView] = useState<"grid" | "list">("grid");

  async function refresh() {
    try {
      const [ind, mats] = await Promise.all([listIndents(), listMaterials()]);
      setIndents(ind);
      const map: Record<string, string[]> = {};
      const info: Record<string, MatInfo> = {};
      for (const m of mats) {
        const key = String(m.material_number ?? "").trim();
        if (!key) continue;
        if (m.images && m.images.length > 0) map[key] = m.images;
        const prev = info[key];
        info[key] = { qty: (prev?.qty ?? 0) + (m.quantity || 0), name: m.name, mfr: m.manufacturer_number || prev?.mfr || null, at: [prev?.at, m.updated_at].filter(Boolean).sort().pop() || null, loc: m.location || prev?.loc || null, desc: m.description || prev?.desc || null };
      }
      setMaterialImages(map);
      setMaterialInfo(info);
    } catch (e: any) {
      toast.error("فشل التحميل: " + e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { refresh(); }, []);

  // Supply tracking derived live from materials quantity vs baseline at indent creation
  function supplyOf(i: Indent) {
    const code = (i.code || "").trim();
    const current = code ? (materialInfo[code]?.qty ?? 0) : 0;
    const baseline = i.baseline_qty ?? current;
    const supplied = Math.max(0, current - baseline);
    const confirmed = Math.max(0, i.notified_qty ?? 0);
    const previous = baseline + confirmed;
    const fresh = Math.max(0, current - previous);
    const requested = i.quantity_no || 0;
    return { current, baseline, supplied, requested, previous, fresh, remaining: Math.max(0, requested - supplied), at: code ? materialInfo[code]?.at ?? null : null };
  }

  const activeIndents = useMemo(() => indents.filter((i) => !i.supplied), [indents]);
  const suppliedIndents = useMemo(
    () => indents.filter((i) => i.supplied).sort((a, b) => (b.supplied_at || "").localeCompare(a.supplied_at || "")),
    [indents],
  );
  const newArrivals = useMemo(
    () => activeIndents.filter((i) => { const s = supplyOf(i); return s.fresh > 0; }),
    [activeIndents, materialInfo],
  );

  async function snoozeArrival(i: Indent) {
    const s = supplyOf(i);
    try {
      await mutateOrQueue({ table: "indents", op: "update", values: { notified_qty: s.supplied }, match: { id: i.id }, label: "تأجيل إشعار توريد" });
      setIndents((prev) => prev.map((x) => (x.id === i.id ? { ...x, notified_qty: s.supplied } : x)));
    } catch (e: any) { toast.error(e.message); }
  }

  async function confirmSupply(i: Indent) {
    const s = supplyOf(i);
    if (s.supplied <= 0) { toast.error("لا توجد كمية موردة بعد إنشاء الإندنت"); return; }
    const status = statusFor(s.requested, s.supplied);
    const values = {
      supplied: true,
      supplied_qty: s.supplied,
      actual_qty: s.current,
      supply_status: status,
      supplied_at: new Date().toISOString(),
      supplied_by: profile?.full_name || profile?.username || profile?.email || null,
      notified_qty: Math.min(i.notified_qty ?? 0, s.supplied),
    };
    try {
      const sent = await mutateOrQueue({ table: "indents", op: "update", values, match: { id: i.id }, label: "تأكيد توريد" });
      setIndents((prev) => prev.map((x) => (x.id === i.id ? { ...x, ...values } : x)));
      toast.success(`${SUPPLY_LABEL[status]} — ${s.supplied} من ${s.requested}${sent ? "" : " (ستُزامن لاحقاً)"}`);
    } catch (e: any) { toast.error(e.message); }
  }

  async function convertToSupply(i: Indent) {
    if (i.supplied) { toast.info("الإندنت موجود بالفعل في التوريد"); return; }
    const s = supplyOf(i);
    const now = new Date().toISOString();
    const user = profile?.full_name || profile?.username || profile?.email || null;
    const values = {
      supplied: true,
      supplied_qty: s.supplied,
      actual_qty: s.current,
      supply_status: statusFor(s.requested, s.supplied),
      supplied_at: now,
      supplied_by: user,
      converted_at: now,
      converted_by: user,
      status: "تم التحويل إلى التوريد",
      notified_qty: Math.min(i.notified_qty ?? 0, s.supplied),
    };
    try {
      const sent = await mutateOrQueue({ table: "indents", op: "update", values, match: { id: i.id }, label: "تحويل إلى التوريد" });
      setIndents((prev) => prev.map((x) => (x.id === i.id ? { ...x, ...values } : x)));
      setTab("supply");
      toast.success(`تم التحويل إلى التوريد${sent ? "" : " (ستُزامن لاحقاً)"}`);
    } catch (e: any) { toast.error(e.message); }
  }

  async function saveSupplyNote(i: Indent, note: string) {
    const v = note.trim() || null;
    try {
      await mutateOrQueue({ table: "indents", op: "update", values: { supply_note: v }, match: { id: i.id }, label: "ملاحظة توريد" });
      setIndents((prev) => prev.map((x) => (x.id === i.id ? { ...x, supply_note: v } : x)));
      toast.success("تم حفظ الملاحظة");
    } catch (e: any) { toast.error(e.message); }
  }

  async function restoreIndent(i: Indent) {
    if (!confirm("إعادة الإندنت إلى القائمة النشطة؟")) return;
    const values = { supplied: false, supply_status: null, supplied_at: null, supplied_by: null, supplied_qty: null, actual_qty: null, notified_qty: i.supplied_qty ?? i.notified_qty ?? 0 };
    try {
      await mutateOrQueue({ table: "indents", op: "update", values, match: { id: i.id }, label: "إرجاع إندنت" });
      setIndents((prev) => prev.map((x) => (x.id === i.id ? { ...x, ...values } : x)));
    } catch (e: any) { toast.error(e.message); }
  }

  // Merge: indent.images + matched material images (by code = material_number)
  function imagesFor(i: Indent): string[] {
    const own = i.images || [];
    const code = (i.code || "").trim();
    const matched = code ? (materialImages[code] || []) : [];
    const set = new Set<string>();
    const out: string[] = [];
    for (const k of [...own, ...matched]) {
      if (!set.has(k)) { set.add(k); out.push(k); }
    }
    return out;
  }

  const uniqueStatuses = useMemo(
    () => Array.from(new Set(indents.map((i) => i.status).filter(Boolean) as string[])).sort(),
    [indents],
  );
  const uniqueSPs = useMemo(
    () => Array.from(new Set(indents.map((i) => i.sp).filter(Boolean) as string[])).sort(),
    [indents],
  );

  const q = searchQuery.toLowerCase();
  const matchesQ = (i: Indent) =>
    i.indent_no.toLowerCase().includes(q) ||
    (i.code?.toLowerCase().includes(q) ?? false) ||
    (i.name_of_materials?.toLowerCase().includes(q) ?? false) ||
    (i.description?.toLowerCase().includes(q) ?? false);
  const filtered = activeIndents.filter((i) => {
    if (!matchesQ(i)) return false;
    if (filterStatus && i.status !== filterStatus) return false;
    if (filterSP && i.sp !== filterSP) return false;
    return true;
  });
  const filteredSupplied = suppliedIndents.filter(matchesQ);

  function ArrivalCard({ i }: { i: Indent }) {
    const s = supplyOf(i);
    const code = (i.code || "").trim();
    const mat = code ? materialInfo[code] : undefined;
    const img = imagesFor(i)[0];
    const msg = s.supplied > s.requested ? `توريد زائد: ${s.supplied} من ${s.requested}` : s.supplied >= s.requested ? "تم توريد كامل الطلب" : `تم توريد ${s.supplied} من ${s.requested}`;
    const cells: [string, React.ReactNode][] = [
      ["المطلوب", s.requested], ["الفعلي السابق", s.previous], ["الفعلي الحالي", s.current],
      ["التوريد الجديد", <span className="text-success">+{s.fresh}</span>], ["إجمالي المورَّد", s.supplied], ["المتبقي", s.remaining],
    ];
    return (
      <div className="bg-card rounded-lg border border-border p-3 text-sm">
        <div className="flex gap-3">
          {img ? <img src={imageUrl(img)} alt="" className="w-16 h-16 object-cover rounded-lg border border-border shrink-0" loading="lazy" />
            : <div className="w-16 h-16 rounded-lg bg-muted flex items-center justify-center shrink-0"><FileText className="w-6 h-6 text-muted-foreground opacity-50" /></div>}
          <div className="min-w-0 flex-1">
            <p className="font-bold truncate">{mat?.name || i.name_of_materials || "-"}</p>
            <p className="text-xs text-muted-foreground">INDENT {i.indent_no}</p>
            <p className="text-xs" dir="ltr">Material No.: {i.code || "-"} · Mfr No.: {mat?.mfr || "-"}</p>
            <p className="text-xs font-semibold text-success mt-1">{msg}</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 text-center text-xs my-3">
          {cells.map(([l, v]) => <div key={l} className="rounded-md bg-muted/50 p-1.5"><p className="text-muted-foreground">{l}</p><p className="font-bold text-sm">{v}</p></div>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground" dir="ltr">{s.at ? new Date(s.at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "-"}</span>
          <button onClick={() => confirmSupply(i)} className="px-3 py-1.5 rounded-lg bg-success text-primary-foreground font-semibold flex items-center gap-1"><PackageCheck className="w-4 h-4" /> تأكيد التوريد</button>
        </div>
      </div>
    );
  }

  function SupplyLine({ i }: { i: Indent }) {
    const s = supplyOf(i);
    return (
      <div className="grid grid-cols-3 gap-2 text-center text-xs rounded-lg border border-border bg-muted/40 p-2 mb-3">
        <div><p className="text-muted-foreground">المطلوب</p><p className="font-bold text-sm">{s.requested}</p></div>
        <div><p className="text-muted-foreground">الفعلي الآن</p><p className="font-bold text-sm">{i.code ? s.current : "-"}</p></div>
        <div><p className="text-muted-foreground">المورَّد</p><p className={`font-bold text-sm ${s.supplied > 0 ? "text-success" : ""}`}>{s.supplied}</p></div>
      </div>
    );
  }

  async function handleExcelImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<any>(ws, { defval: "" });
      const items = rows.map((row) => ({
        indent_no: String(row["INDENT.NO"] || row["INDENT NO"] || row.indent_no || "").trim(),
        ordered_date: row["ORDERED DATE"] || row["DATE"] || row.ordered_date || null,
        code: row["CODE"] || row.code || null,
        description: row["DESCRIPTION"] || row.description || null,
        name_of_materials: row["NAME OF MATERIALS"] || row["NAME"] || row.name_of_materials || null,
        quantity_no: parseInt(row["QUANTITY NO"] || row["QUANTITY"] || row.quantity_no || "0") || 0,
        sp: row["SP"] || row.sp || null,
        pr: row["PR"] || row.pr || null,
        status: row["STATUS"] || row.status || null,
        note: row["NOTE"] || row.note || null,
      })).filter((d) => d.indent_no);

      if (!items.length) { toast.error("لا توجد بيانات صالحة"); return; }

      let imp = 0, upd = 0, fail = 0;
      setProgress({ label: "جاري استيراد الإندنتات...", current: 0, total: items.length });
      const BATCH = 25;
      let done = 0;
      for (let i = 0; i < items.length; i += BATCH) {
        const batch = items.slice(i, i + BATCH);
        await Promise.all(batch.map(async (data) => {
          try {
            const existing = indents.find((i) => i.indent_no === data.indent_no && i.code === data.code);
            if (existing) {
              const { error } = await supabase.from("indents").update(data).eq("id", existing.id);
              if (error) throw error;
              upd++;
            } else {
              const { error } = await supabase.from("indents").insert(data);
              if (error) throw error;
              imp++;
            }
          } catch { fail++; }
        }));
        done += batch.length;
        setProgress({ label: "جاري استيراد الإندنتات...", current: done, total: items.length });
      }
      toast.success(`تم! جديد: ${imp} | محدّث: ${upd}${fail ? ` | فشل: ${fail}` : ""}`);
      refresh();
    } catch (err: any) {
      toast.error("خطأ في الاستيراد: " + err.message);
    } finally {
      setBusy(false);
      setProgress(null);
      e.target.value = "";
    }
  }

  async function handleDeleteAll() {
    if (!confirm("هل تريد حذف جميع الإندنتات؟")) return;
    const { error } = await supabase.from("indents").delete().neq("id", -1);
    if (error) toast.error(error.message); else { toast.success("تم الحذف"); refresh(); }
  }

  async function handleDelete(id: number) {
    if (!confirm("حذف هذا الإندنت؟")) return;
    try {
      const sent = await mutateOrQueue({ table: "indents", op: "delete", match: { id }, label: "حذف إندنت" });
      toast.success(sent ? "تم الحذف" : "تم الحذف محلياً — سيُزامن عند عودة الاتصال");
      refresh();
    } catch (e: any) { toast.error(e.message); }
  }

  async function saveEdit(i: Indent) {
    const payload = {
      indent_no: i.indent_no, ordered_date: i.ordered_date, code: i.code,
      description: i.description, name_of_materials: i.name_of_materials,
      quantity_no: i.quantity_no, sp: i.sp, pr: i.pr, status: i.status, note: i.note,
    };
    try {
      const sent = await mutateOrQueue({ table: "indents", op: "update", values: payload, match: { id: i.id }, label: "تعديل إندنت" });
      toast.success(sent ? "تم التحديث" : "تم الحفظ محلياً — سيُزامن عند عودة الاتصال");
      setEditing(null);
      refresh();
    } catch (e: any) { toast.error(e.message); }
  }

  async function createNew(data: typeof EMPTY) {
    if (!data.indent_no.trim()) { toast.error("رقم الإندنت مطلوب"); return; }
    try {
      const sent = await mutateOrQueue({ table: "indents", op: "insert", values: data, label: "إضافة إندنت" });
      toast.success(sent ? "تم الإضافة" : "تمت الإضافة محلياً — ستُزامن عند عودة الاتصال");
      setCreating(false);
      refresh();
    } catch (e: any) { toast.error(e.message); }
  }

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="animate-spin rounded-full h-12 w-12 border-4 border-primary border-t-transparent" />
    </div>;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {progress && <ProgressOverlay {...progress} />}
      <AppHeader
        title="إدارة الإندنتات"
        subtitle="طلبات الإندنت وحالاتها"
        accent="indigo"
        actions={[
          { label: "إضافة إندنت جديد", icon: Plus, onClick: () => setCreating(true), highlight: true, permission: "indents_create" },
          { label: "استيراد Excel", icon: Upload, fileInput: { accept: ".xlsx,.xls", disabled: busy, onChange: handleExcelImport }, permission: "excel_import" },
          { label: "حذف الكل", icon: Trash2, onClick: handleDeleteAll, danger: true, permission: "indents_delete" },
        ]}
      />


      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="inline-flex bg-card border border-border rounded-xl p-1 shadow-sm mb-4">
          <button onClick={() => setTab("active")} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition ${tab === "active" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"}`}>
            <FileText className="w-4 h-4" /> الإندنتات ({activeIndents.length})
          </button>
          <button onClick={() => setTab("supply")} className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition ${tab === "supply" ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"}`}>
            <Truck className="w-4 h-4" /> توريد ({suppliedIndents.length})
          </button>
        </div>

        {tab === "active" && newArrivals.length > 0 && (
          <section className="mb-4 rounded-xl border border-success/40 bg-success/10 p-3 sm:p-4">
            <p className="font-bold flex items-center gap-2 text-success mb-3"><PackageCheck className="w-5 h-5" /> إشعارات التوريد ({newArrivals.length})</p>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {newArrivals.map((i) => <ArrivalCard key={i.id} i={i} />)}
            </div>
          </section>
        )}

        {tab === "active" ? (
        <>
        <div className="relative mb-4">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input
            type="text"
            placeholder="ابحث في الإندنتات..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pr-12 pl-4 py-3 sm:py-4 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-right"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
          <select value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} className="w-full px-4 py-3 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-right">
            <option value="">جميع الحالات</option>
            {uniqueStatuses.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
          <select value={filterSP} onChange={(e) => setFilterSP(e.target.value)} className="w-full px-4 py-3 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-right">
            <option value="">جميع SP</option>
            {uniqueSPs.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-3 sm:gap-6 mt-4 sm:mt-6">
          <Stat label="إجمالي" value={indents.length} />
          <Stat label="بصور" value={indents.filter((i) => imagesFor(i).length > 0).length} color="text-indigo-600" />
          <Stat label="الكميات" value={indents.reduce((s, i) => s + (i.quantity_no || 0), 0)} color="text-green-600" />
        </div>

        <div className="flex justify-end mt-6 mb-2">
          <div className="inline-flex bg-card border border-border rounded-xl p-1 shadow-sm">
            <button
              onClick={() => setView("grid")}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold transition ${view === "grid" ? "bg-indigo-600 text-white shadow" : "text-muted-foreground hover:text-foreground"}`}
            >
              <LayoutGrid className="w-4 h-4" /> شبكة
            </button>
            <button
              onClick={() => setView("list")}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-semibold transition ${view === "list" ? "bg-indigo-600 text-white shadow" : "text-muted-foreground hover:text-foreground"}`}
            >
              <List className="w-4 h-4" /> قائمة
            </button>
          </div>
        </div>

        {view === "grid" ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 mt-4">
            {filtered.map((i) => {
              const imgs = imagesFor(i);
              return (
              <article key={i.id} className="bg-card rounded-xl shadow-sm border border-border overflow-hidden hover:shadow-lg transition">
                {imgs.length > 0 ? (
                  <div className="relative h-48 bg-gradient-to-br from-muted to-muted/40 overflow-hidden border-b border-border">
                    <div className="flex gap-0.5 h-full overflow-x-auto snap-x snap-mandatory">
                      {imgs.map((k, idx) => (
                        <div key={idx} className="flex-shrink-0 w-full h-full snap-center flex items-center justify-center p-2">
                          <img src={imageUrl(k)} alt="" className="max-w-full max-h-full object-contain rounded-lg" loading="lazy" />
                        </div>
                      ))}
                    </div>
                    <div className="absolute top-2 right-2 px-2 py-1 bg-black/50 text-white text-xs rounded-full">{imgs.length} صورة</div>
                  </div>
                ) : (
                  <div className="h-32 bg-gradient-to-br from-indigo-50 to-indigo-100 dark:from-indigo-950/40 dark:to-indigo-900/20 flex items-center justify-center border-b border-border">
                    <FileText className="w-10 h-10 text-indigo-400 opacity-60" />
                  </div>
                )}
                <div className="p-4 sm:p-5">
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex-1 min-w-0">
                      <h3 className="text-base font-bold text-indigo-700 dark:text-indigo-300">INDENT: {i.indent_no}</h3>
                      {i.name_of_materials && <p className="text-sm font-semibold mt-1 line-clamp-2">{i.name_of_materials}</p>}
                    </div>
                    {i.status && (
                      <span className="px-2 py-1 rounded-full text-xs font-semibold flex-shrink-0 mr-2 bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300">{i.status}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs sm:text-sm mb-3">
                    {i.code && <p><span className="font-semibold text-muted-foreground">CODE:</span> {i.code}</p>}
                    {i.ordered_date && <p><span className="font-semibold text-muted-foreground">التاريخ:</span> {formatDate(i.ordered_date)}</p>}
                    {i.quantity_no > 0 && <p><span className="font-semibold text-muted-foreground">الكمية:</span> {i.quantity_no}</p>}
                    {i.sp && <p><span className="font-semibold text-muted-foreground">SP:</span> {i.sp}</p>}
                    {i.pr && <p><span className="font-semibold text-muted-foreground">PR:</span> {i.pr}</p>}
                  </div>
                  {i.description && <p className="text-xs text-muted-foreground line-clamp-2 mb-3"><span className="font-semibold">الوصف:</span> {i.description}</p>}
                  {i.note && <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 rounded-lg p-2 mb-3 line-clamp-2"><span className="font-semibold">ملاحظة:</span> {i.note}</p>}
                  {supplyOf(i).fresh > 0 ? <div className="mb-3"><ArrivalCard i={i} /></div> : <SupplyLine i={i} />}
                  <div className="flex gap-2">
                    {supplyOf(i).supplied > 0 && (
                      <button onClick={() => confirmSupply(i)} className="flex items-center justify-center gap-1 px-3 py-2 bg-success/15 text-success rounded-lg hover:bg-success/25 font-semibold text-sm">
                        <PackageCheck className="w-4 h-4" /> توريد
                      </button>
                    )}
                    <button onClick={() => setEditing(i)} className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-primary text-primary-foreground rounded-lg hover:opacity-90 font-semibold text-sm">
                      <Edit className="w-4 h-4" /> تحرير
                    </button>
                    <button onClick={() => convertToSupply(i)} className="flex-1 flex items-center justify-center gap-1 px-2 py-2 bg-warning/15 text-warning-foreground border border-warning/40 rounded-lg hover:bg-warning/25 font-semibold text-sm whitespace-nowrap">
                      <Truck className="w-4 h-4" /> تحويل إلى التوريد
                    </button>
                    <button onClick={() => handleDelete(i.id)} className="px-3 py-2 bg-destructive/10 text-destructive rounded-lg hover:bg-destructive/20 font-semibold text-sm">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
              );
            })}
          </div>
        ) : (
          <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden mt-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-muted/60 text-xs uppercase">
                  <tr>
                    <th className="px-3 py-3">صورة</th>
                    <th className="px-3 py-3">INDENT</th>
                    <th className="px-3 py-3">CODE</th>
                    <th className="px-3 py-3">الاسم</th>
                    <th className="px-3 py-3">التاريخ</th>
                    <th className="px-3 py-3">الكمية</th>
                    <th className="px-3 py-3">SP</th>
                    <th className="px-3 py-3">PR</th>
                    <th className="px-3 py-3">الحالة</th>
                    <th className="px-3 py-3">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((i) => {
                    const imgs = imagesFor(i);
                    return (
                    <tr key={i.id} className="border-t border-border hover:bg-muted/40 transition">
                      <td className="px-3 py-2">
                        {imgs.length > 0 ? (
                          <img src={imageUrl(imgs[0])} alt="" className="w-12 h-12 object-cover rounded-lg border border-border" loading="lazy" />
                        ) : (
                          <div className="w-12 h-12 rounded-lg bg-muted flex items-center justify-center"><FileText className="w-5 h-5 text-muted-foreground opacity-50" /></div>
                        )}
                      </td>
                      <td className="px-3 py-2 font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">{i.indent_no}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{i.code || "-"}</td>
                      <td className="px-3 py-2 max-w-[220px] truncate">{i.name_of_materials || "-"}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{formatDate(i.ordered_date)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{(() => { const s = supplyOf(i); return <span><b>{s.requested}</b> / فعلي {i.code ? s.current : "-"}{s.supplied > 0 && <span className="text-success font-semibold"> · ورد {s.supplied}</span>}</span>; })()}</td>
                      <td className="px-3 py-2">{i.sp || "-"}</td>
                      <td className="px-3 py-2">{i.pr || "-"}</td>
                      <td className="px-3 py-2">
                        {i.status ? <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 whitespace-nowrap">{i.status}</span> : "-"}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1">
                          {supplyOf(i).supplied > 0 && <button onClick={() => confirmSupply(i)} title="تأكيد التوريد" className="p-2 bg-success/15 text-success rounded-lg hover:bg-success/25"><PackageCheck className="w-4 h-4" /></button>}
                          <button onClick={() => setEditing(i)} className="p-2 bg-primary/10 text-primary rounded-lg hover:bg-primary/20"><Edit className="w-4 h-4" /></button>
                          <button onClick={() => convertToSupply(i)} title="تحويل إلى التوريد" className="p-2 bg-warning/15 text-warning-foreground rounded-lg hover:bg-warning/25"><Truck className="w-4 h-4" /></button>
                          <button onClick={() => handleDelete(i.id)} className="p-2 bg-destructive/10 text-destructive rounded-lg hover:bg-destructive/20"><Trash2 className="w-4 h-4" /></button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {filtered.length === 0 && (
          <div className="text-center py-16">
            <FileText className="w-16 h-16 text-muted-foreground opacity-30 mx-auto mb-4" />
            <p className="text-muted-foreground text-lg">لا توجد إندنتات</p>
            <p className="text-sm text-muted-foreground mt-2">قم بإضافة إندنت أو استيراد Excel</p>
          </div>
        )}
        </>
        ) : (
          <div className="bg-card rounded-xl shadow-sm border border-border overflow-hidden mt-2">
            <div className="grid grid-cols-3 gap-3 p-4 border-b border-border">
              <Stat label="توريد جزئي" value={suppliedIndents.filter((i) => i.supply_status === "partial").length} />
              <Stat label="مكتمل" value={suppliedIndents.filter((i) => i.supply_status === "complete").length} />
              <Stat label="توريد زائد" value={suppliedIndents.filter((i) => i.supply_status === "over").length} />
            </div>
            <div className="flex justify-end p-3 border-b border-border">
              <div className="inline-flex bg-card border border-border rounded-xl p-1">
                <button onClick={() => setSupplyView("grid")} className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-semibold ${supplyView === "grid" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}><LayoutGrid className="w-4 h-4" /> شبكة</button>
                <button onClick={() => setSupplyView("list")} className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-sm font-semibold ${supplyView === "list" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}><List className="w-4 h-4" /> قائمة</button>
              </div>
            </div>
            {supplyView === "grid" ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4">
                {filteredSupplied.map((i) => {
                  const code = (i.code || "").trim();
                  const mat = code ? materialInfo[code] : undefined;
                  const img = imagesFor(i)[0];
                  const req = i.quantity_no || 0;
                  const sup = i.supplied_qty ?? 0;
                  const fresh = Math.max(0, sup - (i.notified_qty ?? 0));
                  const st = (i.supply_status as SupplyStatus) || statusFor(req, sup);
                  return (
                    <article key={i.id} className="rounded-xl border border-border bg-background overflow-hidden">
                      {img ? <img src={imageUrl(img)} alt="" className="w-full h-40 object-contain bg-muted p-2" loading="lazy" />
                        : <div className="h-28 bg-muted flex items-center justify-center"><FileText className="w-8 h-8 text-muted-foreground opacity-50" /></div>}
                      <div className="p-3 text-sm space-y-2">
                        <div className="flex justify-between gap-2"><p className="font-bold line-clamp-2">{mat?.name || i.name_of_materials || "-"}</p><span className={`h-fit px-2 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${SUPPLY_CLS[st]}`}>{SUPPLY_LABEL[st]}</span></div>
                        <p className="text-xs text-muted-foreground">INDENT {i.indent_no}</p>
                        <p className="text-xs" dir="ltr">Material No.: {i.code || "-"} · Mfr No.: {mat?.mfr || "-"}</p>
                        {(mat?.desc || i.description) && <p className="text-xs text-muted-foreground line-clamp-2">الوصف: {mat?.desc || i.description}</p>}
                        <p className="text-xs text-muted-foreground">الموقع: {mat?.loc || "-"}{i.converted_at ? " · تم التحويل إلى التوريد" : ""}</p>
                        <div className="grid grid-cols-5 gap-1 text-center text-xs">
                          {([["المطلوب", req], ["الفعلي", mat ? mat.qty : i.actual_qty ?? 0], ["الجديد", fresh], ["الإجمالي", sup], ["المتبقي", Math.max(0, req - sup)]] as const).map(([l, v]) => <div key={l} className="rounded bg-muted/50 p-1"><p className="text-muted-foreground">{l}</p><p className="font-bold">{v}</p></div>)}
                        </div>
                        <NoteEditor value={i.supply_note} onSave={(v) => saveSupplyNote(i, v)} />
                        <div className="flex justify-between items-center text-xs text-muted-foreground">
                          <span dir="ltr">{(i.converted_at || i.supplied_at) ? new Date((i.converted_at || i.supplied_at)!).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "-"}</span>
                          <span>{i.converted_by || i.supplied_by || "-"}</span>
                          <button onClick={() => restoreIndent(i)} title="إرجاع للإندنتات" className="p-1.5 bg-muted rounded-lg"><Undo2 className="w-4 h-4" /></button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-muted/60 text-xs">
                  <tr>
                    {["رقم الإندنت", "الصنف", "الصورة", "Material No.", "Manufacturer No.", "الوصف", "الموقع", "الكمية المطلوبة", "الكمية الفعلية", "التوريد الجديد", "إجمالي المورد", "المتبقي", "الحالة", "التاريخ", "المستخدم", "الملاحظة", ""].map((h) => (
                      <th key={h} className="px-3 py-3 whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredSupplied.map((i) => {
                    const code = (i.code || "").trim();
                    const mat = code ? materialInfo[code] : undefined;
                    const imgs = imagesFor(i);
                    const req = i.quantity_no || 0;
                    const sup = i.supplied_qty ?? 0;
                    const st = (i.supply_status as SupplyStatus) || statusFor(req, sup);
                    return (
                      <tr key={i.id} className="border-t border-border hover:bg-muted/40">
                        <td className="px-3 py-2 font-bold text-primary whitespace-nowrap">{i.indent_no}</td>
                        <td className="px-3 py-2 max-w-[220px] truncate">{mat?.name || i.name_of_materials || "-"}</td>
                        <td className="px-3 py-2">
                          {imgs.length > 0 ? <img src={imageUrl(imgs[0])} alt="" className="w-12 h-12 object-cover rounded-lg border border-border" loading="lazy" />
                            : <div className="w-12 h-12 rounded-lg bg-muted flex items-center justify-center"><FileText className="w-5 h-5 text-muted-foreground opacity-50" /></div>}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap" dir="ltr">{i.code || "-"}</td>
                        <td className="px-3 py-2 whitespace-nowrap" dir="ltr">{mat?.mfr || "-"}</td>
                        <td className="px-3 py-2 max-w-[200px] truncate" title={mat?.desc || i.description || ""}>{mat?.desc || i.description || "-"}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{mat?.loc || "-"}</td>
                        <td className="px-3 py-2 font-semibold">{req}</td>
                        <td className="px-3 py-2 font-semibold">{mat ? mat.qty : i.actual_qty ?? "-"}</td>
                        <td className="px-3 py-2 font-semibold text-success">{Math.max(0, sup - (i.notified_qty ?? 0))}</td>
                        <td className="px-3 py-2 font-semibold">{sup}</td>
                        <td className="px-3 py-2 font-semibold">{Math.max(0, req - sup)}</td>
                        <td className="px-3 py-2"><span className={`px-2 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${SUPPLY_CLS[st]}`}>{SUPPLY_LABEL[st]}</span>{i.converted_at && <p className="text-[10px] text-muted-foreground mt-1">تم التحويل إلى التوريد</p>}</td>
                        <td className="px-3 py-2 whitespace-nowrap" dir="ltr">{(i.converted_at || i.supplied_at) ? new Date((i.converted_at || i.supplied_at)!).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" }) : "-"}</td>
                        <td className="px-3 py-2 whitespace-nowrap">{i.converted_by || i.supplied_by || "-"}</td>
                        <td className="px-3 py-2 min-w-[220px]"><NoteEditor value={i.supply_note} onSave={(v) => saveSupplyNote(i, v)} /></td>
                        <td className="px-3 py-2">
                          <button onClick={() => restoreIndent(i)} title="إرجاع للإندنتات" className="p-2 bg-muted rounded-lg hover:bg-muted/70"><Undo2 className="w-4 h-4" /></button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
            {filteredSupplied.length === 0 && <p className="text-center text-muted-foreground py-12">لا توجد عمليات توريد مؤكدة بعد</p>}
          </div>
        )}
      </main>

      {editing && <IndentModal indent={editing} onClose={() => setEditing(null)} onSave={saveEdit} onRefresh={refresh} />}
      {creating && <NewIndentModal onClose={() => setCreating(false)} onCreate={createNew} />}
    </div>
  );
}

function Stat({ label, value, color = "" }: { label: string; value: number; color?: string }) {
  return (
    <div className="bg-card p-3 sm:p-6 rounded-xl shadow-sm border border-border">
      <p className="text-xs sm:text-sm text-muted-foreground mb-1">{label}</p>
      <p className={`text-xl sm:text-3xl font-bold ${color}`}>{value}</p>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="block text-sm font-semibold mb-2">{label}</label>{children}</div>;
}

const inputCls = "w-full px-4 py-3 bg-background border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring";

function IndentFormFields({ i, setI }: { i: any; setI: (i: any) => void }) {
  return (
    <>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="INDENT NO *"><input value={i.indent_no} onChange={(e) => setI({ ...i, indent_no: e.target.value })} className={inputCls} /></Field>
        <Field label="CODE"><input value={i.code || ""} onChange={(e) => setI({ ...i, code: e.target.value || null })} className={inputCls} /></Field>
        <Field label="التاريخ"><input value={i.ordered_date || ""} onChange={(e) => setI({ ...i, ordered_date: e.target.value || null })} placeholder="DD/MM/YYYY" className={inputCls} /></Field>
        <Field label="الكمية"><input type="number" value={i.quantity_no} onChange={(e) => setI({ ...i, quantity_no: parseInt(e.target.value) || 0 })} className={inputCls} /></Field>
        <Field label="SP"><input value={i.sp || ""} onChange={(e) => setI({ ...i, sp: e.target.value || null })} className={inputCls} /></Field>
        <Field label="PR"><input value={i.pr || ""} onChange={(e) => setI({ ...i, pr: e.target.value || null })} className={inputCls} /></Field>
        <Field label="الحالة"><input value={i.status || ""} onChange={(e) => setI({ ...i, status: e.target.value || null })} className={inputCls} /></Field>
      </div>
      <Field label="اسم المادة"><input value={i.name_of_materials || ""} onChange={(e) => setI({ ...i, name_of_materials: e.target.value || null })} className={inputCls} /></Field>
      <Field label="الوصف"><textarea rows={2} value={i.description || ""} onChange={(e) => setI({ ...i, description: e.target.value || null })} className={inputCls + " resize-none"} /></Field>
      <Field label="ملاحظة"><textarea rows={2} value={i.note || ""} onChange={(e) => setI({ ...i, note: e.target.value || null })} className={inputCls + " resize-none"} /></Field>
    </>
  );
}

function IndentModal({ indent, onClose, onSave, onRefresh }: { indent: Indent; onClose: () => void; onSave: (i: Indent) => void; onRefresh: () => void }) {
  const [i, setI] = useState<Indent>(indent);
  const [uploading, setUploading] = useState(false);

  async function uploadOne(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploading(true);
    try {
      const keys: string[] = [];
      for (const f of files) keys.push(await uploadFile(`indents/${i.id}`, f));
      const next = [...i.images, ...keys];
      await supabase.from("indents").update({ images: next }).eq("id", i.id);
      setI({ ...i, images: next });
      onRefresh();
      toast.success("تم رفع الصور");
    } catch (err: any) { toast.error(err.message); }
    finally { setUploading(false); e.target.value = ""; }
  }
  async function removeImage(key: string) {
    const next = i.images.filter((k) => k !== key);
    await supabase.from("indents").update({ images: next }).eq("id", i.id);
    await supabase.storage.from("parts-images").remove([key]);
    setI({ ...i, images: next });
    onRefresh();
  }

  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="border-b border-border px-6 py-4 flex items-center justify-between sticky top-0 bg-card">
          <h2 className="text-2xl font-bold">تحرير الإندنت</h2>
          <button onClick={onClose} className="p-2 hover:bg-muted rounded-lg"><X className="w-6 h-6" /></button>
        </div>
        <div className="p-6 space-y-4">
          <IndentFormFields i={i} setI={setI} />

          <div>
            <label className="block text-sm font-semibold mb-2">الصور ({i.images.length})</label>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 mb-3">
              {i.images.map((k) => (
                <div key={k} className="relative group aspect-square bg-muted rounded-lg overflow-hidden border border-border">
                  <img src={imageUrl(k)} className="w-full h-full object-cover" alt="" />
                  <button onClick={() => removeImage(k)} className="absolute top-1 right-1 p-1 bg-destructive text-white rounded-full opacity-0 group-hover:opacity-100"><X className="w-3 h-3" /></button>
                </div>
              ))}
            </div>
            <label className="flex items-center justify-center gap-2 px-4 py-3 border-2 border-dashed border-border rounded-xl cursor-pointer hover:bg-muted">
              <ImageIcon className="w-5 h-5" />
              <span className="text-sm font-semibold">{uploading ? "جاري الرفع..." : "إضافة صور"}</span>
              <input type="file" accept="image/*" multiple onChange={uploadOne} className="hidden" disabled={uploading} />
            </label>
          </div>

          <div className="flex gap-3 pt-4">
            <button onClick={onClose} className="flex-1 px-6 py-3 bg-muted text-foreground rounded-xl hover:bg-muted/80 font-semibold">إلغاء</button>
            <button onClick={() => onSave(i)} className="flex-1 px-6 py-3 bg-primary text-primary-foreground rounded-xl hover:opacity-90 font-semibold">حفظ التغييرات</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function NewIndentModal({ onClose, onCreate }: { onClose: () => void; onCreate: (d: typeof EMPTY) => void }) {
  const [i, setI] = useState<typeof EMPTY>({ ...EMPTY });
  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="border-b border-border px-6 py-4 flex items-center justify-between sticky top-0 bg-card">
          <h2 className="text-2xl font-bold">إندنت جديد</h2>
          <button onClick={onClose} className="p-2 hover:bg-muted rounded-lg"><X className="w-6 h-6" /></button>
        </div>
        <div className="p-6 space-y-4">
          <IndentFormFields i={i} setI={setI} />
          <p className="text-xs text-muted-foreground">يمكن رفع الصور بعد إنشاء الإندنت من خلال التحرير.</p>
          <div className="flex gap-3 pt-4">
            <button onClick={onClose} className="flex-1 px-6 py-3 bg-muted text-foreground rounded-xl hover:bg-muted/80 font-semibold">إلغاء</button>
            <button onClick={() => onCreate(i)} className="flex-1 px-6 py-3 bg-indigo-600 text-white rounded-xl hover:opacity-90 font-semibold">إنشاء</button>
          </div>
        </div>
      </div>
    </div>
  );
}
