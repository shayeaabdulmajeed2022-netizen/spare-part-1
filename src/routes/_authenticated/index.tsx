import { useAuth } from "@/lib/auth-context";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Search, Package, Trash2, Upload, Edit, X, Image as ImageIcon, ImageOff, ZoomIn, Menu, ChevronDown, ChevronUp, FileSpreadsheet, RefreshCw, Download, Copy, Check, Factory, MapPin, History, FileText } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import {
  PartImageGallery,
  PartImageLightbox,
  PartImagePlaceholder,
  type PartImageLightboxState,
} from "@/components/parts/PartImageGallery";
import { ProgressOverlay } from "@/components/parts/ProgressOverlay";
import { supabase } from "@/lib/department-client";
import { type Indent, type Material, imageUrl, listHistoryMovements, listIndents, listMaterials, uploadFile } from "@/lib/parts-db";
import { warmImageCache } from "@/lib/pwa";
import { exportToExcel } from "@/lib/export-excel";
import { QUEUE_FLUSHED_EVENT, mutateOrQueue } from "@/lib/offline-queue";
import { toast } from "sonner";
import { SapSyncControls } from "@/components/parts/SapSync";
import { useMaterialPrices } from "@/hooks/use-material-prices";
import { canViewMaterialPrices, receiptUnitPrice } from "@/lib/material-prices";

import { PermissionGate } from "@/components/parts/NoAccess";

export const Route = createFileRoute("/_authenticated/")({
  validateSearch: (s: Record<string, unknown>): { q?: string } =>
    typeof s.q === "string" && s.q ? { q: s.q } : {},
  head: () => ({
    meta: [
      { title: "إدارة المواد — قطع الغيار" },
      { name: "description", content: "كتالوج المواد والمخزون مع البحث والفلترة وإدارة الصور." },
      { property: "og:title", content: "إدارة المواد — قطع الغيار" },
      { property: "og:description", content: "كتالوج المواد والمخزون مع البحث والفلترة وإدارة الصور." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <PermissionGate permission="materials_view">
      <MaterialsPage />
    </PermissionGate>
  ),
});

function formatDate(dateStr: string | null) {
  if (!dateStr) return "-";
  const num = parseFloat(dateStr);
  if (!isNaN(num) && num > 40000 && num < 60000) {
    const excelEpoch = new Date(1899, 11, 30);
    const d = new Date(excelEpoch.getTime() + num * 86400000);
    return d.toLocaleDateString("en-GB");
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString("en-GB");
}

function MaterialsPage() {
  const [materials, setMaterials] = useState<Material[]>([]);
  const [indents, setIndents] = useState<Indent[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const { q: initialQ } = Route.useSearch();
  const [searchQuery, setSearchQuery] = useState(String(initialQ ?? ""));
  useEffect(() => { if (initialQ !== undefined) setSearchQuery(String(initialQ)); }, [initialQ]);
  const [filterIndentNo, setFilterIndentNo] = useState("");
  const [filterSP, setFilterSP] = useState("");
  const [editing, setEditing] = useState<Material | null>(null);
  const [editingOldQty, setEditingOldQty] = useState<number>(0);
  const [lightbox, setLightbox] = useState<PartImageLightboxState | null>(null);
  const [showBatch, setShowBatch] = useState(false);
  const [batchImages, setBatchImages] = useState<File[]>([]);
  const [progress, setProgress] = useState<{ label: string; current: number; total: number } | null>(null);
  const { profile, can, user } = useAuth();
  const showPrices = canViewMaterialPrices(can);
  const priceState = useMaterialPrices(user?.id, showPrices, materials);
  const supplyPrices = useMemo(() => new Map((priceState?.rows ?? []).map((row) => [row.material_number, row])), [priceState?.rows]);
  const [arrivals, setArrivals] = useState<{ indent: Indent; material_number: string; material_name: string; oldQty: number; newQty: number }[]>([]);
  const [movementStats, setMovementStats] = useState<Map<string, { moving: boolean; avg3y: number; lastDate: string | null }>>(new Map());

  useEffect(() => {
    (async () => {
      try {
        const all = (await listHistoryMovements()) as { material_number: string; posting_date: string; quantity: number }[];
        const cutoff = new Date();
        cutoff.setFullYear(cutoff.getFullYear() - 3);
        const map = new Map<string, { moving: boolean; avg3y: number; lastDate: string | null }>();
        const agg = new Map<string, { withdrawn3y: number; lastDate: string | null; anyIn3y: boolean }>();
        for (const r of all) {
          const d = new Date(r.posting_date);
          const cur = agg.get(r.material_number) ?? { withdrawn3y: 0, lastDate: null, anyIn3y: false };
          if (d >= cutoff) {
            cur.anyIn3y = true;
            if (r.quantity < 0) cur.withdrawn3y += Math.abs(r.quantity);
          }
          if (!cur.lastDate || r.posting_date > cur.lastDate) cur.lastDate = r.posting_date;
          agg.set(r.material_number, cur);
        }
        for (const [k, v] of agg) {
          map.set(k, { moving: v.anyIn3y, avg3y: v.withdrawn3y / 3, lastDate: v.lastDate });
        }
        setMovementStats(map);
      } catch {}
    })();
  }, []);

  function collectArrivals(changes: { material_number: string; material_name: string; oldQty: number; newQty: number }[], indentList: Indent[]) {
    const result: typeof arrivals = [];
    const closedRe = /(close|done|received|تم|مغلق|وصل|منته)/i;
    for (const ch of changes) {
      if (ch.newQty <= ch.oldQty) continue;
      const mns = ch.material_number.toLowerCase();
      const related = indentList.filter((i) => {
        if (i.status && closedRe.test(i.status)) return false;
        return (i.code && i.code.toLowerCase() === mns) ||
          (i.name_of_materials?.toLowerCase().includes(mns) ?? false);
      });
      for (const ind of related) {
        result.push({ indent: ind, material_number: ch.material_number, material_name: ch.material_name, oldQty: ch.oldQty, newQty: ch.newQty });
      }
    }
    return result;
  }



  async function refresh() {
    try {
      const [m, i] = await Promise.all([listMaterials(), listIndents()]);
      setMaterials(m);
      setIndents(i);
      // تخزين صور الأصناف محلياً لتظهر بدون إنترنت
      warmImageCache([
        ...m.flatMap((x) => (x.images ?? []).slice(0, 2).map((k) => imageUrl(k))),
        ...i.flatMap((x) => (x.images ?? []).slice(0, 1).map((k) => imageUrl(k))),
      ].filter(Boolean));
    } catch (e: any) {
      toast.error("فشل تحميل البيانات: " + e.message);
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    refresh();
    const onFlush = () => void refresh();
    window.addEventListener(QUEUE_FLUSHED_EVENT, onFlush);
    return () => window.removeEventListener(QUEUE_FLUSHED_EVENT, onFlush);
  }, []);

  const getMaterialIndents = (mn: string) =>
    indents.filter((i) => i.code === mn || i.name_of_materials?.toLowerCase().includes(mn.toLowerCase()));

  const uniqueIndentNos = useMemo(
    () => Array.from(new Set(indents.map((i) => i.indent_no).filter(Boolean))).sort(),
    [indents],
  );
  const uniqueSPs = useMemo(
    () => Array.from(new Set(indents.map((i) => i.sp).filter(Boolean) as string[])).sort(),
    [indents],
  );

  const filtered = materials.filter((m) => {
    const q = searchQuery.toLowerCase();
    const matches =
      m.name.toLowerCase().includes(q) ||
      m.material_number.toLowerCase().includes(q) ||
      (m.description?.toLowerCase().includes(q) ?? false) ||
      (m.manufacturer_number?.toLowerCase().includes(q) ?? false);
    if (!matches) return false;
    if (filterIndentNo) {
      const mi = getMaterialIndents(m.material_number);
      if (!mi.some((i) => i.indent_no === filterIndentNo)) return false;
    }
    if (filterSP) {
      const mi = getMaterialIndents(m.material_number);
      if (!mi.some((i) => i.sp === filterSP)) return false;
    }
    return true;
  });

  async function handleExcelImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<any>(ws, { defval: "" });

      // Normalize all rows first
      const items = rows
        .map((row) => ({
          name: String(row["اسم المادة"] ?? row.name ?? "").trim(),
          material_number: String(row["رقم المادة"] ?? row.material_number ?? "").trim(),
          manufacturer_number: String(row["الرقم المصنعي"] ?? row.manufacturer_number ?? "").trim() || null,
          description: String(row["الوصف"] ?? row.description ?? "").trim() || null,
          location: String(row["موقع المادة"] ?? row.location ?? "").trim() || null,
          quantity: parseInt(String(row["الكمية"] ?? row.quantity ?? "0")) || 0,
        }))
        .filter((d) => d.material_number);

      if (!items.length) {
        toast.error("لا توجد أصناف صالحة في الملف");
        return;
      }

      // Fetch all existing material numbers in one query (chunked to avoid URL limits)
      const allNumbers = Array.from(new Set(items.map((i) => i.material_number)));
      const existingMap = new Map<string, number>();
      for (let i = 0; i < allNumbers.length; i += 200) {
        const chunk = allNumbers.slice(i, i + 200);
        const { data, error } = await supabase
          .from("materials")
          .select("id, material_number")
          .in("material_number", chunk);
        if (error) throw error;
        for (const r of data ?? []) existingMap.set(r.material_number, r.id);
      }

      let imp = 0, upd = 0, fail = 0;
      const errors: string[] = [];
      setProgress({ label: "جاري استيراد المواد...", current: 0, total: items.length });

      // Process in parallel batches
      const BATCH = 25;
      let done = 0;
      for (let i = 0; i < items.length; i += BATCH) {
        const batch = items.slice(i, i + BATCH);
        await Promise.all(
          batch.map(async (data) => {
            try {
              const existingId = existingMap.get(data.material_number);
              if (existingId) {
                // لا نمسح البيانات الموجودة (الرقم المصنعي/الوصف/الموقع/الاسم) عندما يكون العمود فارغًا في الملف
                const payload: Partial<typeof data> = { quantity: data.quantity, material_number: data.material_number };
                if (data.name) payload.name = data.name;
                if (data.manufacturer_number) payload.manufacturer_number = data.manufacturer_number;
                if (data.description) payload.description = data.description;
                if (data.location) payload.location = data.location;
                const { error } = await supabase.from("materials").update(payload).eq("id", existingId);
                if (error) throw error;
                upd++;
              } else {
                const { error } = await supabase.from("materials").insert(data);
                if (error) throw error;
                imp++;
              }
            } catch (err: any) {
              fail++;
              if (errors.length < 3) errors.push(`${data.material_number}: ${err.message}`);
            }
          }),
        );
        done += batch.length;
        setProgress({ label: "جاري استيراد المواد...", current: done, total: items.length });
      }

      const msg = `تم! جديد: ${imp} | محدّث: ${upd}${fail ? ` | فشل: ${fail}` : ""}`;
      if (fail) toast.error(msg + (errors.length ? `\n${errors.join("\n")}` : ""));
      else toast.success(msg);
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
    if (!confirm("هل تريد حذف جميع المواد؟")) return;
    const { error } = await supabase.from("materials").delete().neq("id", -1);
    if (error) toast.error(error.message); else { toast.success("تم الحذف"); refresh(); }
  }

  async function handleSyncFromRemote() {
    if (!confirm("سيتم جلب أحدث البيانات من المصدر الخارجي وتحديث الكميات وإضافة الأصناف الجديدة. متابعة؟")) return;
    setBusy(true);
    setProgress({ label: "جاري التحديث من المصدر...", current: 0, total: 1 });
    try {
      const res = await fetch("https://r7vexnfgrew4m.mocha.app/api/materials");
      if (!res.ok) throw new Error("فشل الاتصال بالمصدر");
      const json = await res.json();
      const remote: any[] = json.materials ?? [];
      if (!remote.length) throw new Error("لا توجد بيانات من المصدر");

      const localMap = new Map(materials.map((m) => [m.material_number, m]));
      const updates: { id: number; quantity: number }[] = [];
      const inserts: any[] = [];

      for (const r of remote) {
        const mn = String(r.material_number);
        const local = localMap.get(mn);
        if (local) {
          if (local.quantity !== r.quantity) updates.push({ id: local.id, quantity: r.quantity });
        } else {
          const imgUrl = r.image_key ? `https://r7vexnfgrew4m.mocha.app/api/files/${r.image_key}` : null;
          inserts.push({
            name: r.name ?? "",
            material_number: mn,
            location: r.location ?? null,
            quantity: r.quantity ?? 0,
            manufacturer_number: r.manufacturer_number ?? null,
            description: r.description ?? null,
            images: imgUrl ? [imgUrl] : [],
          });
        }
      }

      const total = updates.length + inserts.length;
      if (!total) { toast.success("لا يوجد تغييرات — كل شيء محدث"); return; }
      setProgress({ label: "جاري التحديث من المصدر...", current: 0, total });
      let done = 0, fail = 0;

      const BATCH = 25;
      for (let i = 0; i < updates.length; i += BATCH) {
        const batch = updates.slice(i, i + BATCH);
        await Promise.all(batch.map(async (u) => {
          const { error } = await supabase.from("materials").update({ quantity: u.quantity }).eq("id", u.id);
          if (error) fail++;
        }));
        done += batch.length;
        setProgress({ label: "تحديث الكميات...", current: done, total });
      }
      for (let i = 0; i < inserts.length; i += BATCH) {
        const batch = inserts.slice(i, i + BATCH);
        const { error } = await supabase.from("materials").insert(batch);
        if (error) fail += batch.length;
        done += batch.length;
        setProgress({ label: "إضافة الأصناف الجديدة...", current: done, total });
      }

      const arr = collectArrivals(
        updates.map((u) => {
          const local = materials.find((m) => m.id === u.id)!;
          return { material_number: local.material_number, material_name: local.name, oldQty: local.quantity, newQty: u.quantity };
        }),
        indents,
      );
      toast.success(`تم! محدّث: ${updates.length} | جديد: ${inserts.length}${fail ? ` | فشل: ${fail}` : ""}`);
      await refresh();
      if (arr.length) setArrivals(arr);

    } catch (err: any) {
      toast.error("خطأ في التحديث: " + err.message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  async function saveEdit(m: Material) {
    const values = {
      name: m.name, material_number: m.material_number,
      manufacturer_number: m.manufacturer_number, description: m.description,
      location: m.location, quantity: m.quantity,
    };
    let applied = true;
    try {
      applied = await mutateOrQueue({ table: "materials", op: "update", values, match: { id: m.id }, label: `تعديل ${m.material_number}` });
    } catch (err: any) {
      toast.error(err?.message ?? "تعذر الحفظ");
      return;
    }
    toast.success(applied ? "تم التحديث" : "لا يوجد اتصال — تم حفظ التعديل وسيُرسل تلقائياً عند عودة الإنترنت");
    const oldQty = editingOldQty;
    setEditing(null);
    await refresh();

    if (m.quantity > oldQty) {
      const arr = collectArrivals(
        [{ material_number: m.material_number, material_name: m.name, oldQty, newQty: m.quantity }],
        indents,
      );
      if (arr.length) setArrivals(arr);
    }

  }

  async function handleBatchImageUpload() {
    if (!batchImages.length) return;
    setBusy(true);
    setProgress({ label: "جاري رفع الصور...", current: 0, total: batchImages.length });
    let ok = 0, skip = 0, done = 0;
    for (const file of batchImages) {
      const code = file.name.match(/^([^.-]+)/)?.[1];
      const mat = materials.find((m) => m.material_number === code);
      if (!mat) { skip++; }
      else {
        try {
          const key = await uploadFile(`materials/${mat.id}`, file);
          await supabase.from("materials").update({ images: [...mat.images, key] }).eq("id", mat.id);
          ok++;
        } catch { skip++; }
      }
      done++;
      setProgress({ label: "جاري رفع الصور...", current: done, total: batchImages.length });
    }
    toast.success(`تم رفع ${ok}، تخطي ${skip}`);
    setBatchImages([]); setShowBatch(false); setBusy(false); setProgress(null); refresh();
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
        title="إدارة المواد"
        subtitle="نظام شامل لإدارة المواد والمخزون"
        actions={[
          { label: "تحديث من المصدر", icon: RefreshCw, onClick: handleSyncFromRemote, highlight: true, permission: "source_update" },
          { permission: "excel_export", label: "تنزيل Excel", icon: Download, onClick: () => {
            const rows = filtered.map((m) => ({
              "رقم المادة": m.material_number,
              "الاسم": m.name,
              "الكمية": m.quantity ?? 0,
              "الموقع": m.location ?? "",
              "رقم الصانع": m.manufacturer_number ?? "",
              "الوصف": m.description ?? "",
              "عدد الصور": m.images?.length ?? 0,
            }));
            if (!exportToExcel(rows, "المواد")) toast.error("لا توجد بيانات للتصدير");
            else toast.success(`تم تصدير ${rows.length} صنف`);
          }},
          { label: "استيراد Excel", icon: Upload, fileInput: { accept: ".xlsx,.xls", disabled: busy, onChange: handleExcelImport }, permission: "excel_import" },
          { label: "رفع صور دفعة", icon: ImageIcon, onClick: () => setShowBatch(true), permission: "bulk_image_upload" },
          { label: "حذف الكل", icon: Trash2, onClick: handleDeleteAll, danger: true, permission: "materials_delete" },
        ]}
      />


      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="text-xl font-bold text-foreground">المواد والمخزون</h2><p className="text-sm text-muted-foreground">عرض {filtered.length.toLocaleString()} من {materials.length.toLocaleString()} صنف</p></div>
          <Link to="/out-of-stock" className="text-sm font-semibold text-primary hover:underline">الأصناف المنتهية ←</Link>
        </div>
        {profile?.is_super_admin && <SapSyncControls onSynced={refresh} />}
        <div className="relative mb-4">
          <Search className="absolute right-4 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground" />
          <input
            type="text"
            placeholder="ابحث عن المواد..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full ps-12 pe-4 py-3 bg-card border border-input rounded-md focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-start"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
          <select value={filterIndentNo} onChange={(e) => setFilterIndentNo(e.target.value)} className="w-full px-4 py-3 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-right">
            <option value="">جميع INDENT.NO</option>
            {uniqueIndentNos.map((n) => <option key={n} value={n!}>{n}</option>)}
          </select>
          <select value={filterSP} onChange={(e) => setFilterSP(e.target.value)} className="w-full px-4 py-3 bg-card border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring shadow-sm text-right">
            <option value="">جميع SP</option>
            {uniqueSPs.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:gap-4 mt-4 sm:mt-6">
          <Stat label="إجمالي" value={materials.length} />
          <Stat label="متوفرة" value={materials.filter((m) => m.quantity > 0).length} color="text-success" />
          <Stat label="منتهية" value={materials.filter((m) => m.quantity === 0).length} color="text-destructive" />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5 mt-6">
          {filtered.map((m) => (
            <MaterialCard
              key={m.id}
              material={m}
              matIndents={getMaterialIndents(m.material_number)}
              movementStat={movementStats.get(m.material_number)}
              showPrices={showPrices}
              priceStatus={priceState?.status}
              receipt={supplyPrices.get(m.material_number)}
              canEdit={can("materials_edit")}
              onEdit={() => { setEditingOldQty(m.quantity); setEditing(m); }}
              onOpenLightbox={setLightbox}
            />
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="text-center py-16">
            <Package className="w-16 h-16 text-muted-foreground opacity-30 mx-auto mb-4" />
            <p className="text-muted-foreground text-lg">لا توجد مواد</p>
            <p className="text-sm text-muted-foreground mt-2">قم باستيراد ملف Excel من القائمة لإضافة مواد</p>
          </div>
        )}
      </main>

      {editing && (
        <EditModal
          material={editing}
          onClose={() => setEditing(null)}
          onSave={saveEdit}
          onRefresh={refresh}
          onOpenLightbox={setLightbox}
        />
      )}
      {lightbox && (
        <PartImageLightbox
          state={lightbox}
          onClose={() => setLightbox(null)}
          onSelectIndex={(index) => setLightbox((prev) => (prev ? { ...prev, index } : null))}
        />
      )}
      {showBatch && (
        <BatchImageModal
          materials={materials}
          batchImages={batchImages}
          setBatchImages={setBatchImages}
          busy={busy}
          onClose={() => { setShowBatch(false); setBatchImages([]); }}
          onUpload={handleBatchImageUpload}
        />
      )}
      {arrivals.length > 0 && (
        <ArrivalsModal
          items={arrivals}
          onClose={() => setArrivals([])}
          onDelete={async (indentId) => {
            const a = arrivals.find((x) => x.indent.id === indentId);
            const ind = a?.indent;
            const base = ind?.baseline_qty ?? a?.oldQty ?? 0;
            const sup = Math.max(0, (a?.newQty ?? 0) - base);
            const req = ind?.quantity_no || 0;
            const status = req > 0 && sup > req ? "over" : sup >= req ? "complete" : "partial";
            const { error } = await supabase.from("indents").update({
              supplied: true, supplied_qty: sup, actual_qty: a?.newQty ?? null, supply_status: status,
              supplied_at: new Date().toISOString(), supplied_by: profile?.full_name || profile?.username || profile?.email || null,
              notified_qty: Math.min(ind?.notified_qty ?? 0, sup),
            }).eq("id", indentId);
            if (error) { toast.error(error.message); return; }
            toast.success("تم نقل الإندنت إلى التوريد");
            setArrivals((prev) => prev.filter((a) => a.indent.id !== indentId));
            refresh();
          }}
          onKeep={(indentId) => {
            setArrivals((prev) => prev.filter((a) => a.indent.id !== indentId));
          }}
        />
      )}
    </div>
  );
}

function Stat({ label, value, color = "" }: { label: string; value: number; color?: string }) {
  return (
    <div className="bg-card p-3 sm:p-5 rounded-md shadow-sm border border-border border-t-2 border-t-primary/50">
      <p className="text-xs sm:text-sm text-muted-foreground mb-1">{label}</p>
      <p className={`text-xl sm:text-3xl font-bold ${color}`}>{value}</p>
    </div>
  );
}

function MaterialCard({
  material: m,
  matIndents,
  movementStat,
  showPrices,
  priceStatus,
  receipt,
  canEdit,
  onEdit,
  onOpenLightbox,
}: {
  material: Material;
  matIndents: Indent[];
  movementStat?: { moving: boolean; avg3y: number; lastDate: string | null };
  showPrices: boolean;
  priceStatus?: "ready" | "loading" | "error";
  receipt?: Parameters<typeof receiptUnitPrice>[0] & { supply_date: string };
  canEdit: boolean;
  onEdit: () => void;
  onOpenLightbox: (state: PartImageLightboxState) => void;
}) {
  const [indentsOpen, setIndentsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const unitPrice = receipt ? receiptUnitPrice(receipt) : null;
  const imgUrls = useMemo(
    () => Array.from(new Set((m.images ?? []).filter(Boolean).map((k) => imageUrl(k)))),
    [m.images],
  );
  const inStock = m.quantity > 0;

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(m.material_number);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("تعذر نسخ رقم المادة");
    }
  };

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg">
      {imgUrls.length > 0 ? (
        <PartImageGallery
          images={imgUrls}
          title={m.name}
          variant="card"
          onOpenLightbox={(index) =>
            onOpenLightbox({
              images: imgUrls,
              index,
              title: m.name,
              subtitle: m.material_number,
            })
          }
        />
      ) : (
        <PartImagePlaceholder />
      )}

      <div className="flex flex-1 flex-col p-4 sm:p-5">
        {/* Header: Title + code + stock readout */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="line-clamp-2 text-[15px] font-bold leading-snug text-foreground sm:text-base" title={m.name}>
              {m.name}
            </h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <Link
                to="/history"
                search={{ material: m.material_number }}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/60 px-2 py-0.5 font-mono text-xs font-semibold text-primary transition hover:border-primary/40 hover:bg-primary/10"
                title="عرض حركة الصنف"
                dir="ltr"
              >
                {m.material_number}
              </Link>
              <button
                type="button"
                onClick={() => void copyCode()}
                className="grid h-6 w-6 place-items-center rounded-md border border-transparent text-muted-foreground transition hover:border-border hover:bg-muted hover:text-foreground"
                title={copied ? "تم النسخ" : "نسخ رقم المادة"}
                aria-label="نسخ رقم المادة"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <div
            className={`flex min-w-[3.75rem] shrink-0 flex-col items-center justify-center rounded-lg border px-2.5 py-1.5 ${
              inStock
                ? "border-success/25 bg-success/10 text-success"
                : "border-destructive/25 bg-destructive/10 text-destructive"
            }`}
          >
            <span className="font-mono text-lg font-bold leading-none tabular-nums">
              {m.quantity.toLocaleString()}
            </span>
            <span className="mt-1 text-[10px] font-semibold leading-none">
              {inStock ? "متوفر" : "نفد"}
            </span>
          </div>
        </div>

        {/* Movement indicator */}
        {movementStat && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-y border-border/70 py-1.5 text-[11px]">
            <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
              <span
                className={`h-2 w-2 rounded-full ${
                  movementStat.moving ? "bg-success" : "bg-warning"
                }`}
              />
              <span>{movementStat.moving ? "صنف متحرك" : "صنف راكد"}</span>
            </span>
            {movementStat.moving && (
              <span className="text-muted-foreground tabular-nums">
                متوسط 3 سنوات: <strong className="text-foreground">{Math.round(movementStat.avg3y).toLocaleString()}</strong>
              </span>
            )}
          </div>
        )}

        {/* Structured specs */}
        {(m.manufacturer_number || m.location || m.description) && (
          <div className="mt-3 space-y-2">
            {(m.manufacturer_number || m.location) && (
              <dl className="grid grid-cols-2 gap-2 rounded-lg border border-border/70 bg-muted/35 p-2.5 text-xs">
                {m.manufacturer_number && (
                  <div className={`min-w-0 ${!m.location ? "col-span-2" : ""}`}>
                    <dt className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                      <Factory className="h-3 w-3 shrink-0" />
                      <span>الرقم المصنعي</span>
                    </dt>
                    <dd className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground" dir="ltr" title={m.manufacturer_number}>
                      {m.manufacturer_number}
                    </dd>
                  </div>
                )}
                {m.location && (
                  <div className={`min-w-0 ${!m.manufacturer_number ? "col-span-2" : ""}`}>
                    <dt className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                      <MapPin className="h-3 w-3 shrink-0" />
                      <span>الموقع</span>
                    </dt>
                    <dd className="mt-0.5 truncate text-xs font-semibold text-foreground" title={m.location}>
                      {m.location}
                    </dd>
                  </div>
                )}
              </dl>
            )}
            {m.description && (
              <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground" title={m.description}>
                {m.description}
              </p>
            )}
          </div>
        )}

        {/* Permission-gated receipt price */}
        {showPrices && (
          <div className="mt-3 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="font-medium text-muted-foreground">سعر الحبة</span>
              <span className="font-bold text-primary tabular-nums">
                {priceStatus === "ready"
                  ? unitPrice === null
                    ? "غير متوفر"
                    : unitPrice.toLocaleString("ar-SA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                  : priceStatus === "error"
                  ? "تعذر تحميل السعر"
                  : "جاري التحميل…"}
              </span>
            </div>
            {priceStatus === "ready" && receipt && unitPrice !== null && (
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                آخر توريد: <time dateTime={receipt.supply_date}>{formatDate(receipt.supply_date)}</time>
              </p>
            )}
          </div>
        )}

        {/* Collapsible linked indents */}
        {matIndents.length > 0 && (
          <div className="mt-3 rounded-lg border border-border bg-muted/25">
            <button
              type="button"
              onClick={() => setIndentsOpen((v) => !v)}
              aria-expanded={indentsOpen}
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-semibold text-foreground transition hover:bg-muted/60 rounded-lg"
            >
              <span className="inline-flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-primary" />
                <span>الإندنتات المرتبطة</span>
                <span className="rounded bg-primary/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
                  {matIndents.length}
                </span>
              </span>
              {indentsOpen ? (
                <ChevronUp className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              )}
            </button>
            {indentsOpen && (
              <div className="space-y-2 border-t border-border p-2.5 max-h-64 overflow-y-auto">
                {matIndents.slice(0, 6).map((i, idx) => (
                  <div key={i.id ?? idx} className="rounded-md border border-border bg-background p-2.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono font-bold text-foreground" dir="ltr">
                        INDENT {i.indent_no}
                      </span>
                      {i.status && (
                        <span className="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                          {i.status}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1 text-muted-foreground">
                      {i.ordered_date && <span><b className="text-foreground/80">التاريخ:</b> {formatDate(i.ordered_date)}</span>}
                      {i.quantity_no > 0 && <span><b className="text-foreground/80">الكمية:</b> {i.quantity_no}</span>}
                      {i.sp && <span><b className="text-foreground/80">SP:</b> {i.sp}</span>}
                      {i.pr && <span><b className="text-foreground/80">PR:</b> {i.pr}</span>}
                    </div>
                    {i.description && (
                      <p className="mt-1.5 line-clamp-2 border-t border-border/60 pt-1 text-muted-foreground">
                        {i.description}
                      </p>
                    )}
                    {i.note && (
                      <p className="mt-1.5 line-clamp-2 rounded bg-warning/15 px-2 py-1 text-foreground">
                        <b>ملاحظة:</b> {i.note}
                      </p>
                    )}
                  </div>
                ))}
                {matIndents.length > 6 && (
                  <p className="text-center text-[11px] font-semibold text-primary">
                    +{matIndents.length - 6} إندنتات أخرى
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Aligned bottom action bar */}
        <div className="mt-auto pt-4">
          <div className="flex items-center gap-2 border-t border-border pt-3">
            {canEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-sm transition hover:opacity-90 sm:text-sm"
              >
                <Edit className="h-4 w-4" />
                <span>تحرير</span>
              </button>
            )}
            <Link
              to="/history"
              search={{ material: m.material_number }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-border bg-background px-3 py-2 text-xs font-semibold text-foreground transition hover:border-primary/40 hover:bg-muted sm:text-sm ${
                canEdit ? "" : "flex-1"
              }`}
              title="عرض حركة الصنف"
            >
              <History className="h-4 w-4 text-primary" />
              <span>الحركة</span>
            </Link>
          </div>
        </div>
      </div>
    </article>
  );
}

function EditModal({
  material,
  onClose,
  onSave,
  onRefresh,
  onOpenLightbox,
}: {
  material: Material;
  onClose: () => void;
  onSave: (m: Material) => void;
  onRefresh: () => void;
  onOpenLightbox: (state: PartImageLightboxState) => void;
}) {
  const [m, setM] = useState<Material>(material);
  const [uploading, setUploading] = useState(false);
  const [failedKeys, setFailedKeys] = useState<Record<string, boolean>>({});
  async function uploadOne(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploading(true);
    try {
      const keys: string[] = [];
      for (const f of files) keys.push(await uploadFile(`materials/${m.id}`, f));
      const next = [...m.images, ...keys];
      await supabase.from("materials").update({ images: next }).eq("id", m.id);
      setM({ ...m, images: next });
      onRefresh();
      toast.success("تم رفع الصور");
    } catch (err: any) { toast.error(err.message); }
    finally { setUploading(false); e.target.value = ""; }
  }
  async function removeImage(key: string) {
    const next = m.images.filter((k) => k !== key);
    await supabase.from("materials").update({ images: next }).eq("id", m.id);
    await supabase.storage.from("parts-images").remove([key]);
    setM({ ...m, images: next });
    onRefresh();
  }
  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
        <div className="border-b border-border px-6 py-4 flex items-center justify-between sticky top-0 bg-card">
          <h2 className="text-2xl font-bold">تحرير المادة</h2>
          <button onClick={onClose} className="p-2 hover:bg-muted rounded-lg"><X className="w-6 h-6" /></button>
        </div>
        <div className="p-6 space-y-4">
          <Field label="اسم المادة"><input value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} className="w-full px-4 py-3 bg-background border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring" /></Field>
          <Field label="رقم المادة"><input value={m.material_number} onChange={(e) => setM({ ...m, material_number: e.target.value })} className="w-full px-4 py-3 bg-background border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring" /></Field>
          <Field label="الرقم المصنعي"><input value={m.manufacturer_number || ""} onChange={(e) => setM({ ...m, manufacturer_number: e.target.value })} className="w-full px-4 py-3 bg-background border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring" /></Field>
          <Field label="الوصف"><textarea rows={3} value={m.description || ""} onChange={(e) => setM({ ...m, description: e.target.value })} className="w-full px-4 py-3 bg-background border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring resize-none" /></Field>
          <Field label="موقع المادة"><input value={m.location || ""} onChange={(e) => setM({ ...m, location: e.target.value })} className="w-full px-4 py-3 bg-background border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring" /></Field>
          <Field label="الكمية"><input type="number" value={m.quantity} onChange={(e) => setM({ ...m, quantity: parseInt(e.target.value) || 0 })} className="w-full px-4 py-3 bg-background border border-input rounded-xl focus:outline-none focus:ring-2 focus:ring-ring" /></Field>

          <div>
            <label className="block text-sm font-semibold mb-2">الصور ({m.images.length})</label>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 mb-3">
              {m.images.map((k, idx) => {
                const url = imageUrl(k);
                const failed = Boolean(failedKeys[k]);
                return (
                  <div key={`${k}-${idx}`} className="relative group aspect-square bg-muted/40 rounded-lg overflow-hidden border border-border">
                    {failed ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-foreground">
                        <ImageOff className="h-5 w-5" />
                        <span className="text-[10px]">تعذر التحميل</span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenLightbox({
                            images: m.images.map((key) => imageUrl(key)),
                            index: idx,
                            title: m.name,
                            subtitle: m.material_number,
                          })
                        }
                        aria-label={`معاينة صورة ${m.name} ${idx + 1}`}
                        className="flex h-full w-full items-center justify-center p-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        <img
                          src={url}
                          onError={() => setFailedKeys((prev) => ({ ...prev, [k]: true }))}
                          className="max-h-full max-w-full rounded object-contain transition-transform duration-200 group-hover:scale-105"
                          alt={`${m.name} ${idx + 1}`}
                        />
                        <span className="pointer-events-none absolute bottom-1 left-1 grid h-6 w-6 place-items-center rounded bg-background/85 text-foreground opacity-0 shadow-sm backdrop-blur-sm transition-opacity group-hover:opacity-100">
                          <ZoomIn className="h-3.5 w-3.5 text-primary" />
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeImage(k)}
                      aria-label="حذف الصورة"
                      title="حذف الصورة"
                      className="absolute top-1 right-1 p-1 bg-destructive text-white rounded-full shadow-sm opacity-95 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
            <label className="flex items-center justify-center gap-2 px-4 py-3 border-2 border-dashed border-border rounded-xl cursor-pointer hover:bg-muted">
              <ImageIcon className="w-5 h-5" />
              <span className="text-sm font-semibold">{uploading ? "جاري الرفع..." : "إضافة صور"}</span>
              <input type="file" accept="image/*" multiple onChange={uploadOne} className="hidden" disabled={uploading} />
            </label>
          </div>

          <div className="flex gap-3 pt-4">
            <button onClick={onClose} className="flex-1 px-6 py-3 bg-muted text-foreground rounded-xl hover:bg-muted/80 font-semibold">إلغاء</button>
            <button onClick={() => onSave(m)} className="flex-1 px-6 py-3 bg-primary text-primary-foreground rounded-xl hover:opacity-90 font-semibold">حفظ التغييرات</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="block text-sm font-semibold mb-2">{label}</label>{children}</div>;
}

function BatchImageModal({ materials, batchImages, setBatchImages, busy, onClose, onUpload }: {
  materials: Material[]; batchImages: File[]; setBatchImages: (f: File[]) => void; busy: boolean; onClose: () => void; onUpload: () => void;
}) {
  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
        <div className="border-b border-border px-6 py-4 flex items-center justify-between sticky top-0 bg-card">
          <div><h2 className="text-2xl font-bold">رفع صور دفعة واحدة</h2><p className="text-sm text-muted-foreground mt-1">سمِّ كل صورة برقم المادة (مثال: 12345.jpg)</p></div>
          <button onClick={onClose} className="p-2 hover:bg-muted rounded-lg"><X className="w-6 h-6" /></button>
        </div>
        <div className="p-6">
          <label className="flex flex-col items-center justify-center w-full h-40 border-2 border-dashed border-border rounded-xl hover:border-primary cursor-pointer bg-muted/30">
            <FileSpreadsheet className="w-10 h-10 text-muted-foreground mb-2" />
            <p className="text-sm font-medium">اضغط لاختيار الصور</p>
            <input type="file" accept="image/*" multiple onChange={(e) => setBatchImages(Array.from(e.target.files || []))} className="hidden" />
          </label>
          {batchImages.length > 0 && (
            <div className="mt-6">
              <p className="text-sm font-semibold mb-3">الصور المحددة ({batchImages.length})</p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-h-80 overflow-y-auto p-2">
                {batchImages.map((img, i) => {
                  const code = img.name.match(/^([^.-]+)/)?.[1];
                  const mat = materials.find((m) => m.material_number === code);
                  return (
                    <div key={i} className={`border-2 rounded-lg p-2 ${mat ? "border-green-500 bg-green-500/10" : "border-destructive bg-destructive/10"}`}>
                      <BatchImagePreview file={img} alt={mat?.name || img.name} />
                      <p className="text-xs mt-1 font-semibold truncate">{code || "?"}</p>
                      <p className={`text-[10px] truncate ${mat ? "text-green-600" : "text-destructive"}`}>{mat?.name || "لم يتم العثور"}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="flex gap-3 mt-6">
            <button onClick={onClose} className="flex-1 px-6 py-3 bg-muted rounded-xl hover:bg-muted/80 font-semibold">إلغاء</button>
            <button onClick={onUpload} disabled={busy || !batchImages.length} className="flex-1 px-6 py-3 bg-primary text-primary-foreground rounded-xl hover:opacity-90 font-semibold disabled:opacity-50">
              {busy ? "جاري الرفع..." : "رفع الصور"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function BatchImagePreview({ file, alt }: { file: File; alt: string }) {
  const [url, setUrl] = useState<string>("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const objUrl = URL.createObjectURL(file);
    setUrl(objUrl);
    setFailed(false);
    return () => URL.revokeObjectURL(objUrl);
  }, [file]);

  return (
    <div className="flex h-20 w-full items-center justify-center rounded bg-muted/40 p-1 overflow-hidden">
      {!url || failed ? (
        <ImageOff className="h-5 w-5 text-muted-foreground" />
      ) : (
        <img
          src={url}
          alt={alt}
          onError={() => setFailed(true)}
          className="max-h-full max-w-full rounded object-contain"
        />
      )}
    </div>
  );
}

function ArrivalsModal({ items, onClose, onDelete, onKeep }: {
  items: { indent: Indent; material_number: string; material_name: string; oldQty: number; newQty: number }[];
  onClose: () => void;
  onDelete: (indentId: number) => void;
  onKeep: (indentId: number) => void;
}) {
  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
      <div className="bg-card rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] overflow-y-auto">
        <div className="border-b border-border px-6 py-4 flex items-center justify-between sticky top-0 bg-card">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold">قطع وصلت — مراجعة الإندنتات</h2>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1">زادت الكمية لقطع لها إندنتات مفتوحة. هل تريد نقل الإندنت إلى التوريد أو إبقاءه؟</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-muted rounded-lg"><X className="w-6 h-6" /></button>
        </div>
        <div className="p-4 sm:p-6 space-y-3">
          {items.map((a) => (
            <div key={a.indent.id} className="border border-border rounded-xl p-4 bg-gradient-to-br from-amber-50 to-card dark:from-amber-950/30">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm sm:text-base">{a.material_name}</p>
                  <p className="text-xs text-muted-foreground">رقم المادة: {a.material_number}</p>
                  <p className="text-xs mt-1">
                    <span className="text-muted-foreground">الكمية: </span>
                    <span className="font-semibold text-red-600">{a.oldQty}</span>
                    <span className="mx-1">→</span>
                    <span className="font-semibold text-green-600">{a.newQty}</span>
                    <span className="mr-2 text-green-700 dark:text-green-400 font-bold">(+{a.newQty - a.oldQty})</span>
                  </p>
                </div>
                <span className="px-3 py-1 rounded-full text-xs font-bold bg-indigo-600 text-white flex-shrink-0">INDENT {a.indent.indent_no}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] text-muted-foreground mb-3">
                {a.indent.quantity_no > 0 && <span><b className="text-foreground">الكمية:</b> {a.indent.quantity_no}</span>}
                {a.indent.sp && <span><b className="text-foreground">SP:</b> {a.indent.sp}</span>}
                {a.indent.pr && <span><b className="text-foreground">PR:</b> {a.indent.pr}</span>}
                {a.indent.status && <span><b className="text-foreground">الحالة:</b> {a.indent.status}</span>}
              </div>
              <div className="flex gap-2">
                <button onClick={() => onDelete(a.indent.id)} className="flex-1 px-4 py-2 bg-destructive text-white rounded-lg hover:opacity-90 text-sm font-semibold">
                  تأكيد التوريد (نقل إلى التوريد)
                </button>
                <button onClick={() => onKeep(a.indent.id)} className="flex-1 px-4 py-2 bg-muted text-foreground rounded-lg hover:bg-muted/80 text-sm font-semibold">
                  إبقاء الإندنت
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className="border-t border-border px-6 py-4 sticky bottom-0 bg-card">
          <button onClick={onClose} className="w-full px-6 py-2.5 bg-primary text-primary-foreground rounded-xl hover:opacity-90 font-semibold">إغلاق</button>
        </div>
      </div>
    </div>
  );
}
