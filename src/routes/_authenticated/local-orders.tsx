import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Download, Upload, Plus, LayoutGrid, List, Search, Trash2, Pencil, Link2, Package, Save, X } from "lucide-react";
import { toast } from "sonner";
import { AppHeader } from "@/components/parts/AppHeader";
import { PermissionGate } from "@/components/parts/NoAccess";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { exportToExcel } from "@/lib/export-excel";
import { cachedRead, type Material, imageUrl, listMaterials } from "@/lib/parts-db";
import { mutateOrQueue } from "@/lib/offline-queue";

export const Route = createFileRoute("/_authenticated/local-orders")({
  head: () => ({
    meta: [
      { title: "الطلبات المحلية — قطع الغيار" },
      { name: "description", content: "إدارة طلبات الشراء المحلية وربطها بالمواد مع استيراد وتصدير Excel." },
      { property: "og:title", content: "الطلبات المحلية — قطع الغيار" },
      { property: "og:description", content: "إدارة طلبات الشراء المحلية وربطها بالمواد." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <PermissionGate permission="local_orders_view">
      <LocalOrdersPage />
    </PermissionGate>
  ),
});

type LocalOrder = {
  id: number;
  purchase_order: string | null;
  purchase_requisition: string | null;
  material: string | null;
  linked_material_number: string | null;
  quantity_requested: number;
  unit_of_measure: string | null;
  short_text: string | null;
  manufacturer_part_no: string | null;
  total_value: number | null;
  release_date: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
};

type Draft = Omit<LocalOrder, "id" | "created_at" | "created_by">;

const COLS: { key: keyof Draft; label: string; aliases: string[] }[] = [
  { key: "purchase_order", label: "Purchase Order", aliases: ["purchase order", "po", "purchasing document", "أمر الشراء"] },
  { key: "purchase_requisition", label: "Purchase Requisition", aliases: ["purchase requisition", "pr", "طلب الشراء"] },
  { key: "material", label: "Material", aliases: ["material", "material no", "material number", "رقم المادة", "المادة"] },
  { key: "quantity_requested", label: "Quantity Requested", aliases: ["quantity requested", "quantity", "qty", "الكمية"] },
  { key: "unit_of_measure", label: "Unit of Measure", aliases: ["unit of measure", "uom", "unit", "الوحدة"] },
  { key: "short_text", label: "Short Text", aliases: ["short text", "description", "الوصف"] },
  { key: "manufacturer_part_no", label: "Manufacturer Part No.", aliases: ["manufacturer part no.", "manufacturer part no", "manufacturer part number", "mpn", "الرقم المصنعي"] },
  { key: "total_value", label: "Total Value", aliases: ["total value", "value", "القيمة"] },
  { key: "release_date", label: "Release Date", aliases: ["release date", "date", "تاريخ الإصدار"] },
  { key: "notes", label: "ملاحظات", aliases: ["ملاحظات", "notes", "note"] },
];

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const clean = (v: unknown) => { const s = String(v ?? "").trim(); return s ? s.replace(/\.0+$/, "") : null; };

function toDate(v: unknown): string | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") { const d = XLSX.SSF.parse_date_code(v); return d ? `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}` : null; }
  const s = String(v).trim();
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
}
const toNum = (v: unknown) => { const n = Number(String(v ?? "").replace(/,/g, "")); return isFinite(n) ? n : 0; };
const dupKey = (r: { purchase_order: string | null; purchase_requisition: string | null; material: string | null }) => `${r.purchase_order ?? ""}|${r.purchase_requisition ?? ""}|${r.material ?? ""}`;

const emptyDraft: Draft = { purchase_order: "", purchase_requisition: "", material: "", linked_material_number: null, quantity_requested: 1, unit_of_measure: "", short_text: "", manufacturer_part_no: "", total_value: null, release_date: null, notes: "" };

async function fetchOrders(): Promise<LocalOrder[]> {
  return cachedRead<LocalOrder>("local_orders", fetchOrdersRemote);
}

async function fetchOrdersRemote(): Promise<LocalOrder[]> {
  const all: LocalOrder[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await (supabase as any).from("local_orders").select("*").order("id", { ascending: false }).range(from, from + 999);
    if (error) throw error;
    all.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return all;
}

function LocalOrdersPage() {
  const { can, profile } = useAuth();
  const [orders, setOrders] = useState<LocalOrder[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [q, setQ] = useState("");
  const [linkFilter, setLinkFilter] = useState<"all" | "linked" | "unlinked">("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState<"date_desc" | "date_asc" | "po_asc" | "po_desc">("date_desc");
  const [editing, setEditing] = useState<{ id: number | null; draft: Draft } | null>(null);
  const [preview, setPreview] = useState<{ rows: Draft[]; dups: number; errors: string[] } | null>(null);
  const [linking, setLinking] = useState<LocalOrder | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try { const [o, m] = await Promise.all([fetchOrders(), listMaterials()]); setOrders(o); setMaterials(m); }
    catch (e: any) { toast.error(e.message ?? "تعذر التحميل"); }
    setLoading(false);
  };
  useEffect(() => { load(); const v = localStorage.getItem("local-orders-view"); if (v === "list" || v === "grid") setView(v); }, []);
  const setViewSaved = (v: "grid" | "list") => { setView(v); localStorage.setItem("local-orders-view", v); };

  const byNumber = useMemo(() => { const m = new Map<string, Material>(); materials.forEach((x) => m.set(String(x.material_number).trim(), x)); return m; }, [materials]);
  const matOf = (o: LocalOrder) => byNumber.get((o.linked_material_number || o.material || "").trim());

  const filtered = useMemo(() => {
    const s = norm(q);
    let r = orders.filter((o) => {
      const m = matOf(o);
      if (linkFilter === "linked" && !m) return false;
      if (linkFilter === "unlinked" && m) return false;
      if (from && (!o.release_date || o.release_date < from)) return false;
      if (to && (!o.release_date || o.release_date > to)) return false;
      if (!s) return true;
      return [o.purchase_order, o.purchase_requisition, o.material, o.manufacturer_part_no, o.short_text, m?.name, m?.manufacturer_number].some((x) => norm(x).includes(s));
    });
    r = [...r].sort((a, b) => {
      if (sort.startsWith("date")) { const c = (a.release_date ?? "").localeCompare(b.release_date ?? ""); return sort === "date_asc" ? c : -c; }
      const c = (a.purchase_order ?? "").localeCompare(b.purchase_order ?? "", undefined, { numeric: true });
      return sort === "po_asc" ? c : -c;
    });
    return r;
  }, [orders, q, linkFilter, from, to, sort, byNumber]);

  const save = async () => {
    if (!editing) return;
    const d = editing.draft;
    const payload = { ...d, material: clean(d.material), purchase_order: clean(d.purchase_order), purchase_requisition: clean(d.purchase_requisition), quantity_requested: toNum(d.quantity_requested), total_value: d.total_value === null || (d.total_value as any) === "" ? null : toNum(d.total_value), release_date: d.release_date || null };
    setBusy(true);
    const res = editing.id
      ? await mutateOrQueue({ table: "local_orders", op: "update", values: payload, match: { id: editing.id } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }))
      : await mutateOrQueue({ table: "local_orders", op: "insert", values: { ...payload, created_by: profile?.username ?? null, created_at: new Date().toISOString() } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }));
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success("تم الحفظ"); setEditing(null); load();
  };

  const remove = async (o: LocalOrder) => {
    if (!confirm(`حذف الطلب ${o.purchase_order ?? o.id}؟`)) return;
    const { error } = await mutateOrQueue({ table: "local_orders", op: "delete", match: { id: o.id } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }));
    if (error) return toast.error(error.message);
    toast.success("تم الحذف"); setOrders((p) => p.filter((x) => x.id !== o.id));
  };

  const saveNote = async (o: LocalOrder, notes: string | null) => {
    const { error } = await mutateOrQueue({ table: "local_orders", op: "update", values: { notes }, match: { id: o.id } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }));
    if (error) return toast.error(error.message);
    setOrders((p) => p.map((x) => (x.id === o.id ? { ...x, notes } : x)));
    toast.success(notes ? "تم حفظ الملاحظة" : "تم حذف الملاحظة");
  };

  const link = async (o: LocalOrder, num: string | null) => {
    const { error } = await mutateOrQueue({ table: "local_orders", op: "update", values: { linked_material_number: num }, match: { id: o.id } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }));
    if (error) return toast.error(error.message);
    setOrders((p) => p.map((x) => (x.id === o.id ? { ...x, linked_material_number: num } : x)));
    setLinking(null); toast.success(num ? "تم الربط" : "تم إلغاء الربط");
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; e.target.value = "";
    if (!f) return;
    try {
      const wb = XLSX.read(await f.arrayBuffer());
      const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: "" });
      if (!raw.length) return toast.error("الملف فارغ");
      const headers = Object.keys(raw[0]);
      const map = new Map<keyof Draft, string>();
      COLS.forEach((c) => { const h = headers.find((h) => c.aliases.includes(norm(h))); if (h) map.set(c.key, h); });
      if (!map.has("material") && !map.has("purchase_order")) return toast.error("لم يتم العثور على أعمدة Material أو Purchase Order");
      const existing = new Set(orders.map(dupKey));
      const seen = new Set<string>();
      const rows: Draft[] = []; const errors: string[] = []; let dups = 0;
      raw.forEach((r, i) => {
        const g = (k: keyof Draft) => (map.has(k) ? r[map.get(k)!] : "");
        const d: Draft = {
          purchase_order: clean(g("purchase_order")), purchase_requisition: clean(g("purchase_requisition")), material: clean(g("material")),
          linked_material_number: null, quantity_requested: toNum(g("quantity_requested")), unit_of_measure: clean(g("unit_of_measure")),
          short_text: clean(g("short_text")), manufacturer_part_no: clean(g("manufacturer_part_no")),
          total_value: map.has("total_value") && g("total_value") !== "" ? toNum(g("total_value")) : null,
          release_date: toDate(g("release_date")), notes: clean(g("notes")),
        };
        if (!d.material && !d.purchase_order && !d.purchase_requisition) return;
        if (!d.material) errors.push(`سطر ${i + 2}: رقم Material فارغ`);
        const k = dupKey(d);
        if (existing.has(k) || seen.has(k)) { dups++; return; }
        seen.add(k); rows.push(d);
      });
      setPreview({ rows, dups, errors });
    } catch (err: any) { toast.error(err.message ?? "تعذر قراءة الملف"); }
  };

  const confirmImport = async () => {
    if (!preview) return;
    setBusy(true);
    const user = profile?.username ?? null;
    try {
      for (let i = 0; i < preview.rows.length; i += 500) {
        const { error } = await (supabase as any).from("local_orders").insert(preview.rows.slice(i, i + 500).map((r) => ({ ...r, created_by: user })));
        if (error) throw error;
      }
      const linked = preview.rows.filter((r) => r.material && byNumber.has(r.material)).length;
      toast.success(`تم استيراد ${preview.rows.length} طلب — مرتبط: ${linked}، غير مرتبط: ${preview.rows.length - linked}`);
      setPreview(null); load();
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };

  const doExport = () => {
    const rows = filtered.map((o) => {
      const m = matOf(o);
      return {
        "Purchase Order": o.purchase_order ?? "", "Purchase Requisition": o.purchase_requisition ?? "", Material: o.material ?? "",
        "Quantity Requested": o.quantity_requested, "Unit of Measure": o.unit_of_measure ?? "", "Short Text": o.short_text ?? "",
        "Manufacturer Part No.": o.manufacturer_part_no ?? "", "Total Value": o.total_value ?? "", "Release Date": o.release_date ?? "",
        ملاحظات: o.notes ?? "", "اسم الصنف": m?.name ?? "", "حالة الربط": m ? "مرتبط" : "صنف غير مرتبط",
      };
    });
    if (!exportToExcel(rows, "local-orders", "Local Orders")) toast.error("لا توجد بيانات للتصدير");
  };

  const canCreate = can("indents_create") || can("excel_import");
  const canEdit = can("indents_edit");
  const canDelete = can("indents_delete");

  return (
    <div className="min-h-screen bg-background">
      <AppHeader
        title="الطلبات المحلية"
        subtitle={`${filtered.length} من ${orders.length} طلب`}
        actions={[
          ...(canCreate ? [{ label: "إضافة طلب", icon: Plus, highlight: true, onClick: () => setEditing({ id: null, draft: { ...emptyDraft } }) }] : []),
          ...(can("excel_import") ? [{ label: "استيراد Excel", icon: Upload, fileInput: { accept: ".xlsx,.xls,.csv", onChange: onFile } }] : []),
          { label: "تصدير Excel", icon: Download, onClick: doExport, permission: "excel_export" as const },
        ]}
      />
      <main className="mx-auto max-w-7xl space-y-4 p-4">
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-card p-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="absolute right-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="بحث: PO، PR، Material، الرقم المصنعي، اسم الصنف" className="h-9 w-full rounded-md border bg-background pr-9 pl-3 text-sm" />
          </div>
          <select value={linkFilter} onChange={(e) => setLinkFilter(e.target.value as any)} className="h-9 rounded-md border bg-background px-2 text-sm">
            <option value="all">كل الطلبات</option><option value="linked">مرتبط</option><option value="unlinked">غير مرتبط</option>
          </select>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">من<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm" /></label>
          <label className="flex items-center gap-1 text-xs text-muted-foreground">إلى<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm" /></label>
          <select value={sort} onChange={(e) => setSort(e.target.value as any)} className="h-9 rounded-md border bg-background px-2 text-sm">
            <option value="date_desc">الأحدث إصداراً</option><option value="date_asc">الأقدم إصداراً</option>
            <option value="po_asc">رقم الطلب ↑</option><option value="po_desc">رقم الطلب ↓</option>
          </select>
          <div className="flex rounded-md border">
            <Button size="sm" variant={view === "grid" ? "default" : "ghost"} onClick={() => setViewSaved("grid")}><LayoutGrid className="h-4 w-4" /> شبكة</Button>
            <Button size="sm" variant={view === "list" ? "default" : "ghost"} onClick={() => setViewSaved("list")}><List className="h-4 w-4" /> قائمة</Button>
          </div>
        </div>

        {loading ? <p className="p-8 text-center text-muted-foreground">جارٍ التحميل…</p>
          : !filtered.length ? <p className="p-8 text-center text-muted-foreground">لا توجد طلبات</p>
          : view === "grid" ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((o) => {
                const m = matOf(o); const img = m?.images?.[0];
                return (
                  <div key={o.id} className="flex flex-col overflow-hidden rounded-lg border bg-card">
                    <div className="flex h-40 items-center justify-center bg-muted">
                      {img ? <img src={imageUrl(img)} alt={m?.name} className="h-full w-full object-contain" loading="lazy" /> : <Package className="h-10 w-10 text-muted-foreground" />}
                    </div>
                    <div className="flex flex-1 flex-col gap-2 p-3 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-semibold">{m?.name ?? o.short_text ?? "—"}</p>
                        <LinkBadge linked={!!m} />
                      </div>
                      <Info k="PO" v={o.purchase_order} /><Info k="PR" v={o.purchase_requisition} />
                      <Info k="Material" v={o.material} /><Info k="Manufacturer No." v={m?.manufacturer_number || o.manufacturer_part_no} />
                      <Info k="الكمية" v={`${o.quantity_requested} ${o.unit_of_measure ?? ""}`} />
                      <Info k="القيمة" v={o.total_value != null ? o.total_value.toLocaleString() : null} />
                      <Info k="تاريخ الإصدار" v={o.release_date} />
                      {m && <Info k="الموقع / المخزون" v={`${m.location ?? "—"} / ${m.quantity}`} />}
                      <NoteBox order={o} canEdit={canEdit} onSave={saveNote} />
                      <Actions o={o} canEdit={canEdit} canDelete={canDelete} onEdit={() => setEditing({ id: o.id, draft: { ...o } })} onDelete={() => remove(o)} onLink={() => setLinking(o)} />
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-sm">
                <thead className="bg-muted text-xs"><tr>{["صورة", "PO", "PR", "Material", "اسم الصنف", "Manufacturer No.", "الكمية", "الوحدة", "القيمة", "تاريخ الإصدار", "الربط", "ملاحظات", ""].map((h) => <th key={h} className="p-2 text-right">{h}</th>)}</tr></thead>
                <tbody>
                  {filtered.map((o) => {
                    const m = matOf(o); const img = m?.images?.[0];
                    return (
                      <tr key={o.id} className="border-t align-top">
                        <td className="p-2">{img ? <img src={imageUrl(img)} alt="" className="h-10 w-10 rounded object-cover" /> : <Package className="h-6 w-6 text-muted-foreground" />}</td>
                        <td className="p-2">{o.purchase_order}</td><td className="p-2">{o.purchase_requisition}</td><td className="p-2 font-mono">{o.material}</td>
                        <td className="p-2">{m?.name ?? o.short_text}</td><td className="p-2">{m?.manufacturer_number || o.manufacturer_part_no}</td>
                        <td className="p-2">{o.quantity_requested}</td><td className="p-2">{o.unit_of_measure}</td>
                        <td className="p-2">{o.total_value?.toLocaleString()}</td><td className="p-2 whitespace-nowrap">{o.release_date}</td>
                        <td className="p-2"><LinkBadge linked={!!m} /></td>
                        <td className="min-w-[180px] p-2"><NoteBox order={o} canEdit={canEdit} onSave={saveNote} /></td>
                        <td className="p-2"><Actions o={o} canEdit={canEdit} canDelete={canDelete} onEdit={() => setEditing({ id: o.id, draft: { ...o } })} onDelete={() => remove(o)} onLink={() => setLinking(o)} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
      </main>

      {editing && (
        <Modal title={editing.id ? "تعديل طلب" : "إضافة طلب"} onClose={() => setEditing(null)}>
          <div className="grid gap-3 sm:grid-cols-2">
            {COLS.map((c) => (
              <label key={c.key} className={`text-xs ${c.key === "notes" || c.key === "short_text" ? "sm:col-span-2" : ""}`}>
                {c.label}
                <input
                  type={c.key === "release_date" ? "date" : c.key === "quantity_requested" || c.key === "total_value" ? "number" : "text"}
                  value={(editing.draft[c.key] as any) ?? ""}
                  onChange={(e) => setEditing({ ...editing, draft: { ...editing.draft, [c.key]: e.target.value } })}
                  className="mt-1 h-9 w-full rounded-md border bg-background px-2 text-sm"
                />
              </label>
            ))}
          </div>
          <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => setEditing(null)}>إلغاء</Button><Button disabled={busy} onClick={save}>حفظ</Button></div>
        </Modal>
      )}

      {preview && (
        <Modal title="معاينة الاستيراد" onClose={() => setPreview(null)} wide>
          <div className="mb-3 flex flex-wrap gap-3 text-sm">
            <span>طلبات جديدة: <b>{preview.rows.length}</b></span>
            <span>مكررة (تم تجاهلها): <b>{preview.dups}</b></span>
            <span>مرتبطة بالمواد: <b>{preview.rows.filter((r) => r.material && byNumber.has(r.material)).length}</b></span>
            <span className="text-destructive">أخطاء: <b>{preview.errors.length}</b></span>
          </div>
          {preview.errors.length > 0 && <ul className="mb-3 max-h-24 overflow-auto text-xs text-destructive">{preview.errors.slice(0, 50).map((e) => <li key={e}>{e}</li>)}</ul>}
          <div className="max-h-[50vh] overflow-auto rounded border">
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-muted"><tr>{["PO", "PR", "Material", "الكمية", "الوحدة", "Short Text", "MPN", "القيمة", "التاريخ", "الربط"].map((h) => <th key={h} className="p-1.5 text-right">{h}</th>)}</tr></thead>
              <tbody>{preview.rows.slice(0, 200).map((r, i) => (
                <tr key={i} className="border-t"><td className="p-1.5">{r.purchase_order}</td><td className="p-1.5">{r.purchase_requisition}</td><td className="p-1.5">{r.material}</td><td className="p-1.5">{r.quantity_requested}</td><td className="p-1.5">{r.unit_of_measure}</td><td className="p-1.5">{r.short_text}</td><td className="p-1.5">{r.manufacturer_part_no}</td><td className="p-1.5">{r.total_value}</td><td className="p-1.5">{r.release_date}</td><td className="p-1.5"><LinkBadge linked={!!r.material && byNumber.has(r.material)} /></td></tr>
              ))}</tbody>
            </table>
          </div>
          {preview.rows.length > 200 && <p className="mt-1 text-xs text-muted-foreground">تُعرض أول 200 سطر فقط</p>}
          <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => setPreview(null)}>إلغاء</Button><Button disabled={busy || !preview.rows.length} onClick={confirmImport}>{busy ? "جارٍ الاستيراد…" : `استيراد ${preview.rows.length}`}</Button></div>
        </Modal>
      )}

      {linking && <LinkModal order={linking} materials={materials} onClose={() => setLinking(null)} onPick={(n) => link(linking, n)} />}
    </div>
  );
}

function Info({ k, v }: { k: string; v: string | number | null | undefined }) {
  return <div className="flex justify-between gap-2 text-xs"><span className="text-muted-foreground">{k}</span><span className="break-all text-left font-medium">{v || "—"}</span></div>;
}
function LinkBadge({ linked }: { linked: boolean }) {
  return <span className={`shrink-0 rounded px-2 py-0.5 text-[11px] ${linked ? "bg-primary/10 text-primary" : "bg-destructive/10 text-destructive"}`}>{linked ? "مرتبط" : "صنف غير مرتبط"}</span>;
}
function Actions({ o, canEdit, canDelete, onEdit, onDelete, onLink }: { o: LocalOrder; canEdit: boolean; canDelete: boolean; onEdit: () => void; onDelete: () => void; onLink: () => void }) {
  return (
    <div className="mt-auto flex flex-wrap gap-1 pt-1">
      {canEdit && <Button size="sm" variant="outline" onClick={onEdit}><Pencil className="h-3.5 w-3.5" /> تحرير</Button>}
      {canEdit && <Button size="sm" variant="outline" onClick={onLink}><Link2 className="h-3.5 w-3.5" /> {o.linked_material_number ? "تغيير الربط" : "ربط يدوي"}</Button>}
      {canDelete && <Button size="sm" variant="ghost" onClick={onDelete}><Trash2 className="h-3.5 w-3.5 text-destructive" /></Button>}
    </div>
  );
}
function NoteBox({ order, canEdit, onSave }: { order: LocalOrder; canEdit: boolean; onSave: (o: LocalOrder, n: string | null) => void }) {
  const [edit, setEdit] = useState(false); const [val, setVal] = useState(order.notes ?? "");
  useEffect(() => setVal(order.notes ?? ""), [order.notes]);
  if (edit) return (
    <div className="space-y-1">
      <textarea value={val} onChange={(e) => setVal(e.target.value)} rows={2} className="w-full rounded-md border bg-background p-2 text-xs" />
      <div className="flex gap-1">
        <Button size="sm" onClick={() => { onSave(order, val.trim() || null); setEdit(false); }}><Save className="h-3.5 w-3.5" /></Button>
        <Button size="sm" variant="ghost" onClick={() => setEdit(false)}><X className="h-3.5 w-3.5" /></Button>
      </div>
    </div>
  );
  return (
    <div className="rounded-md bg-muted/60 p-2 text-xs">
      <p className="whitespace-pre-wrap">{order.notes || <span className="text-muted-foreground">لا توجد ملاحظة</span>}</p>
      {canEdit && <div className="mt-1 flex gap-2">
        <button className="text-primary" onClick={() => setEdit(true)}>{order.notes ? "تعديل" : "إضافة ملاحظة"}</button>
        {order.notes && <button className="text-destructive" onClick={() => confirm("حذف الملاحظة؟") && onSave(order, null)}>حذف</button>}
      </div>}
    </div>
  );
}
function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/40 p-4" onClick={onClose}>
      <div className={`max-h-[90vh] w-full overflow-auto rounded-lg bg-card p-4 shadow-lg ${wide ? "max-w-5xl" : "max-w-2xl"}`} onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">{title}</h2><Button size="sm" variant="ghost" onClick={onClose}><X className="h-4 w-4" /></Button></div>
        {children}
      </div>
    </div>
  );
}
function LinkModal({ order, materials, onClose, onPick }: { order: LocalOrder; materials: Material[]; onClose: () => void; onPick: (n: string | null) => void }) {
  const [s, setS] = useState(order.manufacturer_part_no ?? order.material ?? "");
  const res = useMemo(() => { const t = norm(s); if (!t) return materials.slice(0, 30); return materials.filter((m) => [m.material_number, m.name, m.manufacturer_number].some((x) => norm(x).includes(t))).slice(0, 30); }, [s, materials]);
  return (
    <Modal title={`ربط الطلب ${order.purchase_order ?? ""} بصنف`} onClose={onClose}>
      <input value={s} onChange={(e) => setS(e.target.value)} placeholder="ابحث في المواد" className="mb-2 h-9 w-full rounded-md border bg-background px-2 text-sm" />
      <div className="max-h-[50vh] space-y-1 overflow-auto">
        {res.map((m) => (
          <button key={m.id} onClick={() => onPick(String(m.material_number))} className="flex w-full items-center gap-2 rounded border p-2 text-right text-sm hover:bg-muted">
            {m.images?.[0] ? <img src={imageUrl(m.images[0])} alt="" className="h-10 w-10 rounded object-cover" /> : <Package className="h-6 w-6 text-muted-foreground" />}
            <div><p className="font-medium">{m.name}</p><p className="text-xs text-muted-foreground">{m.material_number} · {m.manufacturer_number ?? "—"}</p></div>
          </button>
        ))}
      </div>
      {order.linked_material_number && <Button className="mt-3" variant="outline" onClick={() => onPick(null)}>إلغاء الربط اليدوي</Button>}
    </Modal>
  );
}
