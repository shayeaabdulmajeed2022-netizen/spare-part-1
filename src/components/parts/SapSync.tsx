import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { getSapSettings, saveSapSettings, testSapConnection, runSapSync } from "@/lib/sap.functions";
import { toast } from "sonner";
import { X } from "lucide-react";

type Report = Awaited<ReturnType<typeof runSapSync>>;

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-foreground/40 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-card text-card-foreground border border-border rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-border">
          <h3 className="font-bold text-lg">{title}</h3>
          <button onClick={onClose} className="p-1 rounded hover:bg-muted" aria-label="إغلاق"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

const statusLabel: Record<string, string> = { success: "ناجحة", partial: "جزئية", failed: "فاشلة" };

export function ReportView({ r }: { r: Report }) {
  return (
    <div className="space-y-4">
      {r.mock && <p className="text-sm rounded-md bg-muted p-2">وضع الاختبار التجريبي — النتائج محاكاة ولم تتغير الكميات الفعلية.</p>}
      {r.message && <p className="text-sm text-muted-foreground">{r.message}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
        {[["الإجمالي", r.total], ["غير موجودة محليًا", r.new_count], ["المحدثة", r.updated_count], ["الثابتة", r.unchanged_count], ["الأخطاء", r.failed_count]].map(([l, v]) => (
          <div key={l as string} className="rounded-md border border-border p-2"><div className="text-xl font-bold">{v as number}</div><div className="text-xs text-muted-foreground">{l}</div></div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">الحالة: {statusLabel[r.status] ?? r.status} — المدة {(r.duration_ms / 1000).toFixed(1)} ث</p>
      {r.changes_diff.length > 0 && (
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="border-b border-border text-start"><th className="p-2 text-start">رقم المادة</th><th className="p-2 text-start">الاسم</th><th className="p-2">السابقة</th><th className="p-2">الجديدة</th></tr></thead>
          <tbody>{r.changes_diff.map((d) => (
            <tr key={d.material_number} className="border-b border-border"><td className="p-2 font-mono">{d.material_number}</td><td className="p-2">{d.name}</td><td className="p-2 text-center">{d.old}</td><td className="p-2 text-center font-bold text-primary">{d.new}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </div>
  );
}

export function SapSyncControls({ onSynced }: { onSynced: () => void }) {
  const getFn = useServerFn(getSapSettings), saveFn = useServerFn(saveSapSettings), testFn = useServerFn(testSapConnection), runFn = useServerFn(runSapSync);
  const [s, setS] = useState<any>(null);
  const [secret, setSecret] = useState("");
  const [open, setOpen] = useState<"settings" | "report" | "logs" | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => { getFn().then(setS).catch(() => {}); }, []);

  async function sync() {
    if (s && !s.mock_mode && !s.configured) { toast.error("بانتظار إعداد الاتصال بـ SAP — افتح الإعدادات"); setOpen("settings"); return; }
    setBusy(true);
    try { const r = await runFn(); setReport(r); setOpen("report"); if (!r.mock) onSynced(); }
    catch (e: any) { toast.error(e?.message ?? "فشلت المزامنة"); }
    finally { setBusy(false); }
  }
  async function save() {
    setBusy(true);
    try { const n = await saveFn({ data: { ...s, secret: secret || undefined } }); setS(n); setSecret(""); toast.success("تم حفظ الإعدادات"); }
    catch (e: any) { toast.error(e?.message ?? "تعذر الحفظ"); } finally { setBusy(false); }
  }
  async function test() {
    setBusy(true);
    try { const r = await testFn(); r.ok ? toast.success(r.message) : toast.error(r.message); } finally { setBusy(false); }
  }
  async function openLogs() {
    const { data } = await (supabase as any).from("sap_sync_logs").select("*").order("created_at", { ascending: false }).limit(50);
    setLogs(data ?? []); setOpen("logs");
  }

  const stateText = !s ? "..." : s.mock_mode ? "وضع تجريبي" : s.configured ? "متصل" : "بانتظار إعداد الاتصال";
  const inp = "w-full px-3 py-2 bg-background border border-input rounded-md text-sm";
  const f = (k: string, label: string, type = "text") => (
    <label className="block text-sm"><span className="text-muted-foreground">{label}</span>
      <input type={type} className={inp} value={s?.[k] ?? ""} onChange={(e) => setS({ ...s, [k]: type === "number" ? Number(e.target.value) : e.target.value })} dir="ltr" /></label>
  );

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
      <span className="font-semibold text-sm">SAP S/4HANA</span>
      <span className="text-xs rounded-full bg-muted px-2 py-0.5">{stateText}</span>
      <div className="flex-1" />
      <button disabled={busy} onClick={sync} className="px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-50">{busy ? "جارٍ..." : "مزامنة من SAP"}</button>
      <button onClick={() => setOpen("settings")} className="px-3 py-1.5 rounded-md border border-border text-sm">الإعدادات</button>
      <button onClick={openLogs} className="px-3 py-1.5 rounded-md border border-border text-sm">سجل المزامنة</button>

      {open === "settings" && s && (
        <Modal title="إعدادات SAP Integration" onClose={() => setOpen(null)}>
          <div className="grid sm:grid-cols-2 gap-3">
            {f("base_url", "Base URL (https://)")}{f("api_endpoint", "API Endpoint")}
            {f("sap_client", "Client")}{f("system_id", "System ID")}
            <label className="block text-sm"><span className="text-muted-foreground">طريقة المصادقة</span>
              <select className={inp} value={s.auth_method} onChange={(e) => setS({ ...s, auth_method: e.target.value })}>
                <option value="basic">Basic</option><option value="bearer">Bearer Token</option><option value="oauth">OAuth (Token)</option>
              </select></label>
            {f("username", "اسم المستخدم")}
            <label className="block text-sm"><span className="text-muted-foreground">كلمة المرور / التوكن {s.has_secret && "(محفوظة — اتركها فارغة للإبقاء)"}</span>
              <input type="password" className={inp} value={secret} onChange={(e) => setSecret(e.target.value)} dir="ltr" /></label>
            {f("plant", "Plant")}{f("storage_location", "Storage Location")}{f("timeout_ms", "مهلة الاتصال (ms)", "number")}
          </div>
          <label className="flex items-center gap-2 mt-4 text-sm"><input type="checkbox" checked={s.mock_mode} onChange={(e) => setS({ ...s, mock_mode: e.target.checked })} /> وضع الاختبار التجريبي (Mock Mode)</label>
          <div className="flex gap-2 mt-4 justify-end">
            <button disabled={busy} onClick={test} className="px-3 py-1.5 rounded-md border border-border text-sm">اختبار الاتصال</button>
            <button disabled={busy} onClick={save} className="px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-sm">حفظ الإعدادات</button>
          </div>
        </Modal>
      )}
      {open === "report" && report && <Modal title="تقرير المزامنة" onClose={() => setOpen(null)}><ReportView r={report} /></Modal>}
      {open === "logs" && (
        <Modal title="سجل مزامنة SAP" onClose={() => setOpen(null)}>
          {logs.length === 0 ? <p className="text-sm text-muted-foreground">لا توجد عمليات بعد.</p> : (
            <div className="space-y-2">{logs.map((l) => (
              <button key={l.id} onClick={() => { setReport(l); setOpen("report"); }} className="w-full text-start rounded-md border border-border p-2 text-sm hover:bg-muted">
                <div className="flex justify-between"><span>{new Date(l.created_at).toLocaleString("ar")}</span><span>{statusLabel[l.status] ?? l.status}{l.mock ? " (تجريبي)" : ""}</span></div>
                <div className="text-xs text-muted-foreground">{l.user_name ?? "—"} · الإجمالي {l.total} · محدثة {l.updated_count} · أخطاء {l.failed_count}</div>
              </button>
            ))}</div>
          )}
        </Modal>
      )}
    </div>
  );
}
