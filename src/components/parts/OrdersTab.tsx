import { useMemo, useState } from "react";
import { CheckCircle2, FileText, LayoutGrid, List, Package, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/department-client";
import { type Indent, type Material, imageUrl } from "@/lib/parts-db";
import { mutateOrQueue } from "@/lib/offline-queue";

export type MaterialOrder = {
  id: number;
  material_number: string;
  requested_qty: number;
  status: string;
  added_by: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  created_at: string;
  notes?: string | null;
};

export type LocalOrderRef = {
  id: number;
  purchase_requisition: string | null;
  purchase_order: string | null;
  material: string | null;
  linked_material_number: string | null;
};

function OrderNote({ o, onSave }: { o: MaterialOrder; onSave: (v: string | null) => void }) {
  const [edit, setEdit] = useState(false);
  const [val, setVal] = useState(o.notes ?? "");
  if (edit) return (
    <div className="space-y-1">
      <textarea value={val} onChange={(e) => setVal(e.target.value)} rows={2} placeholder="اكتب ملاحظة..."
        className="w-full rounded-md border border-input bg-background p-2 text-xs" />
      <div className="flex gap-2 text-xs">
        <button className="rounded bg-primary px-2 py-1 font-semibold text-primary-foreground" onClick={() => { onSave(val.trim() || null); setEdit(false); }}>حفظ</button>
        <button className="rounded border border-border px-2 py-1" onClick={() => { setVal(o.notes ?? ""); setEdit(false); }}>إلغاء</button>
      </div>
    </div>
  );
  return (
    <div className="rounded-md bg-muted/60 p-2 text-xs">
      <p className="whitespace-pre-wrap">{o.notes || <span className="text-muted-foreground">لا توجد ملاحظة</span>}</p>
      <div className="mt-1 flex gap-3">
        <button className="text-primary" onClick={() => { setVal(o.notes ?? ""); setEdit(true); }}>{o.notes ? "تعديل" : "إضافة ملاحظة"}</button>
        {o.notes && <button className="text-destructive" onClick={() => confirm("حذف الملاحظة؟") && onSave(null)}>حذف</button>}
      </div>
    </div>
  );
}

const fmt = (d?: string | null) =>
  d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—";

export function OrdersTab({ orders, materials, indents = [], localOrders = [], user, onChange }: {
  orders: MaterialOrder[];
  materials: Material[];
  indents?: Indent[];
  localOrders?: LocalOrderRef[];
  user: string;
  onChange: () => void;
}) {
  const [view, setView] = useState<"grid" | "list">("grid");
  const [filter, setFilter] = useState<"all" | "not_ordered" | "ordered">("all");
  const byNo = useMemo(() => {
    const m = new Map<string, Material>();
    for (const x of materials) m.set(x.material_number.trim(), x);
    return m;
  }, [materials]);
  const indentsByOrder = useMemo(() => {
    const map = new Map<string, Indent[]>();
    for (const o of orders) {
      const no = o.material_number.trim();
      if (map.has(no)) continue;
      const needle = no.toLowerCase();
      const matched = needle
        ? indents.filter(
            (i) =>
              i.code?.trim().toLowerCase() === needle ||
              (i.name_of_materials?.toLowerCase().includes(needle) ?? false),
          )
        : [];
      const seen = new Set<string>();
      const unique = matched.filter((i) => {
        const key = `${i.indent_no.trim()}|${(i.status ?? "").trim()}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      map.set(no, unique);
    }
    return map;
  }, [orders, indents]);
  const localPrsByOrder = useMemo(() => {
    const map = new Map<string, { id: number; pr: string; po: string | null }[]>();
    if (!localOrders.length) return map;
    for (const o of orders) {
      const no = o.material_number.trim();
      if (map.has(no)) continue;
      const needle = no.toLowerCase();
      if (!needle) {
        map.set(no, []);
        continue;
      }
      const seen = new Set<string>();
      const items: { id: number; pr: string; po: string | null }[] = [];
      for (const lo of localOrders) {
        const matKey = (lo.linked_material_number || lo.material || "").trim().toLowerCase();
        if (matKey !== needle) continue;
        const pr = (lo.purchase_requisition ?? "").trim();
        if (!pr) continue;
        const po = (lo.purchase_order ?? "").trim() || null;
        const dedupeKey = `${pr}|${po ?? ""}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        items.push({ id: lo.id, pr, po });
      }
      map.set(no, items);
    }
    return map;
  }, [orders, localOrders]);

  const rows = orders.filter((o) => filter === "all" || o.status === filter);
  const orderedCount = orders.filter((o) => o.status === "ordered").length;

  async function setStatus(o: MaterialOrder, ordered: boolean) {
    const { error } = await mutateOrQueue({ table: "material_orders", op: "update", values: ordered ? { status: "ordered", confirmed_by: user, confirmed_at: new Date().toISOString() } : { status: "not_ordered", confirmed_by: null, confirmed_at: null }, match: { id: o.id } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }));
    if (error) return toast.error("فشل التحديث: " + error.message);
    toast.success(ordered ? "تم تأكيد الطلب" : "أُعيدت الحالة إلى «لم يتم الطلب»");
    onChange();
  }
  async function setQty(o: MaterialOrder, q: number) {
    if (!Number.isFinite(q) || q < 1 || q === o.requested_qty) return;
    const { error } = await mutateOrQueue({ table: "material_orders", op: "update", values: { requested_qty: q }, match: { id: o.id } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }));
    if (error) return toast.error(error.message);
    onChange();
  }
  async function saveNote(o: MaterialOrder, notes: string | null) {
    const { error } = await mutateOrQueue({ table: "material_orders", op: "update", values: { notes }, match: { id: o.id } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }));
    if (error) return toast.error(error.message);
    toast.success(notes ? "تم حفظ الملاحظة" : "تم حذف الملاحظة");
    onChange();
  }
  async function remove(o: MaterialOrder) {
    if (!confirm("إزالة هذا الصنف من الطلبات؟ (لن يُحذف من الأصناف المنتهية)")) return;
    const { error } = await mutateOrQueue({ table: "material_orders", op: "delete", match: { id: o.id } }).then(() => ({ error: null as any }), (e: any) => ({ error: e }));
    if (error) return toast.error(error.message);
    onChange();
  }

  const Badge = ({ o }: { o: MaterialOrder }) => (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-bold ${o.status === "ordered" ? "bg-success/15 text-success border-success/40" : "bg-warning/15 text-warning-foreground border-warning/40"}`}>
      {o.status === "ordered" ? "تم الطلب" : "لم يتم الطلب"}
    </span>
  );
  const Action = ({ o }: { o: MaterialOrder }) =>
    o.status === "ordered" ? (
      <button onClick={() => setStatus(o, false)} className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-muted">
        <RotateCcw className="h-3.5 w-3.5" /> إرجاع إلى «لم يتم الطلب»
      </button>
    ) : (
      <button onClick={() => setStatus(o, true)} className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground hover:opacity-90">
        <CheckCircle2 className="h-3.5 w-3.5" /> تأكيد أنه تم الطلب
      </button>
    );
  const QtyInput = ({ o }: { o: MaterialOrder }) => (
    <input type="number" min={1} defaultValue={o.requested_qty} onBlur={(e) => setQty(o, Number(e.target.value))}
      className="w-16 rounded border border-input bg-background px-1 py-0.5 text-center text-sm" aria-label="الكمية المطلوبة" />
  );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2 text-sm">
          {([["all", `الكل (${orders.length})`], ["not_ordered", `لم يتم الطلب (${orders.length - orderedCount})`], ["ordered", `تم الطلب (${orderedCount})`]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setFilter(k)} className={`rounded-lg border px-3 py-1.5 ${filter === k ? "border-primary bg-primary/10 font-bold text-primary" : "border-border bg-card"}`}>{l}</button>
          ))}
        </div>
        <div className="flex rounded-lg border border-border bg-card p-0.5">
          <button onClick={() => setView("grid")} className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-sm ${view === "grid" ? "bg-primary text-primary-foreground" : ""}`}><LayoutGrid className="h-4 w-4" />شبكة</button>
          <button onClick={() => setView("list")} className={`inline-flex items-center gap-1 rounded-md px-3 py-1.5 text-sm ${view === "list" ? "bg-primary text-primary-foreground" : ""}`}><List className="h-4 w-4" />قائمة</button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="rounded-xl border border-border bg-card p-12 text-center text-muted-foreground">لا توجد طلبات بعد. أضف أصنافاً من تبويب «أصناف منتهية».</div>
      ) : view === "grid" ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {rows.map((o) => {
            const m = byNo.get(o.material_number.trim());
            const linkedIndents = indentsByOrder.get(o.material_number.trim()) ?? [];
            const linkedPrs = localPrsByOrder.get(o.material_number.trim()) ?? [];
            return (
              <article key={o.id} className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
                <div className="flex h-52 items-center justify-center border-b border-border bg-muted/40">
                  {m?.images[0] ? <img src={imageUrl(m.images[0])} alt={m.name} className="max-h-full max-w-full object-contain p-2" loading="lazy" /> : <Package className="h-14 w-14 text-muted-foreground opacity-40" />}
                </div>
                <div className="space-y-2 p-4 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="line-clamp-2 font-bold">{m?.name ?? o.material_number}</h3>
                    <Badge o={o} />
                  </div>
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                    <dt className="text-muted-foreground">Material No.</dt><dd className="font-mono" dir="ltr">{o.material_number}</dd>
                    <dt className="text-muted-foreground">Manufacturer No.</dt><dd className="font-mono" dir="ltr">{m?.manufacturer_number || "—"}</dd>
                    <dt className="text-muted-foreground">الموقع</dt><dd>{m?.location || "—"}</dd>
                    <dt className="text-muted-foreground">الكمية الحالية</dt><dd className={`font-bold ${(m?.quantity ?? 0) > 0 ? "text-success" : "text-destructive"}`}>{m?.quantity ?? 0}</dd>
                    <dt className="text-muted-foreground">الكمية المطلوبة</dt><dd><QtyInput o={o} /></dd>
                    <dt className="text-muted-foreground">تاريخ الإضافة</dt><dd dir="ltr" className="text-right">{fmt(o.created_at)}</dd>
                    <dt className="text-muted-foreground">أضافه</dt><dd>{o.added_by || "—"}</dd>
                    {o.status === "ordered" && (<><dt className="text-muted-foreground">تأكيد الطلب</dt><dd>{o.confirmed_by} <span dir="ltr">{fmt(o.confirmed_at)}</span></dd></>)}
                  </dl>
                  {o.status === "not_ordered" && (
                    <div className="space-y-2">
                      <div className={`rounded-lg border p-2.5 text-xs ${linkedIndents.length > 0 ? "border-warning/35 bg-warning/10" : "border-border bg-muted/40"}`}>
                        <div className="flex items-center gap-1.5 font-bold">
                          <FileText className={`h-3.5 w-3.5 ${linkedIndents.length > 0 ? "text-warning" : "text-muted-foreground"}`} />
                          <span className={linkedIndents.length > 0 ? "text-foreground" : "text-muted-foreground"}>
                            {linkedIndents.length > 0 ? `رقم الإندنت المرتبط (${linkedIndents.length})` : "لا يوجد إندنت مرتبط"}
                          </span>
                        </div>
                        {linkedIndents.length > 0 && (
                          <div className="mt-1.5 space-y-1">
                            {linkedIndents.slice(0, 3).map((i) => (
                              <div key={i.id} className="flex items-center justify-between gap-2 rounded bg-card/70 px-2 py-1 text-[11px]">
                                <span className="font-mono font-semibold text-foreground" dir="ltr">INDENT {i.indent_no}</span>
                                {i.status && <span className="truncate text-muted-foreground">{i.status}</span>}
                              </div>
                            ))}
                            {linkedIndents.length > 3 && (
                              <p className="text-center text-[10px] text-muted-foreground">+{linkedIndents.length - 3} أخرى</p>
                            )}
                          </div>
                        )}
                      </div>
                      {linkedPrs.length > 0 && (
                        <div className="rounded-lg border border-info/35 bg-info/10 p-2.5 text-xs">
                          <div className="flex items-center gap-1.5 font-bold">
                            <FileText className="h-3.5 w-3.5 text-info" />
                            <span className="text-foreground">
                              الطلبات المحلية — رقم PR ({linkedPrs.length})
                            </span>
                          </div>
                          <div className="mt-1.5 space-y-1">
                            {linkedPrs.slice(0, 3).map((item) => (
                              <div key={item.id} className="flex items-center justify-between gap-2 rounded bg-card/70 px-2 py-1 text-[11px]">
                                <span className="font-mono font-semibold text-foreground" dir="ltr">PR {item.pr}</span>
                                {item.po && <span className="truncate font-mono text-muted-foreground" dir="ltr">PO {item.po}</span>}
                              </div>
                            ))}
                            {linkedPrs.length > 3 && (
                              <p className="text-center text-[10px] text-muted-foreground">+{linkedPrs.length - 3} أخرى</p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {m?.description && <p className="line-clamp-2 text-xs text-muted-foreground">{m.description}</p>}
                  <OrderNote o={o} onSave={(v) => saveNote(o, v)} />
                  <div className="flex items-center justify-between gap-2 pt-2">
                    <Action o={o} />
                    <button onClick={() => remove(o)} aria-label="إزالة" className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>{["الصنف", "الصورة", "Material No.", "Manufacturer No.", "الكمية الحالية", "الكمية المطلوبة", "الحالة", "تاريخ الطلب", "المستخدم", "ملاحظات", ""].map((h) => <th key={h} className="whitespace-nowrap px-3 py-2 text-right">{h}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((o) => {
                const m = byNo.get(o.material_number.trim());
                return (
                  <tr key={o.id} className="border-t border-border">
                    <td className="max-w-56 px-3 py-2 font-semibold">{m?.name ?? "—"}</td>
                    <td className="px-3 py-2">{m?.images[0] ? <img src={imageUrl(m.images[0])} alt="" className="h-12 w-12 rounded object-contain" loading="lazy" /> : <Package className="h-6 w-6 text-muted-foreground" />}</td>
                    <td className="px-3 py-2 font-mono" dir="ltr">{o.material_number}</td>
                    <td className="px-3 py-2 font-mono" dir="ltr">{m?.manufacturer_number || "—"}</td>
                    <td className="px-3 py-2 text-center font-bold">{m?.quantity ?? 0}</td>
                    <td className="px-3 py-2 text-center"><QtyInput o={o} /></td>
                    <td className="px-3 py-2"><Badge o={o} /></td>
                    <td className="whitespace-nowrap px-3 py-2" dir="ltr">{fmt(o.created_at)}</td>
                    <td className="px-3 py-2">{o.added_by || "—"}</td>
                    <td className="min-w-[200px] px-3 py-2"><OrderNote o={o} onSave={(v) => saveNote(o, v)} /></td>
                    <td className="whitespace-nowrap px-3 py-2"><Action o={o} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
