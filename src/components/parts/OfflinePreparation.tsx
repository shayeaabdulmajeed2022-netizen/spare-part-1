import { useEffect, useRef, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { Download, LoaderCircle, CheckCircle2, AlertTriangle, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth-context";
import { departmentCacheKey } from "@/lib/department-scope";
import { prepareOffline } from "@/lib/offline-preparation.browser";
import type { PreparationProgress, PreparationResult } from "@/lib/offline-preparation";

export function OfflinePreparation({ online }: { online: boolean }) {
  const { can, user, department, refresh } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<PreparationProgress | null>(null);
  const [result, setResult] = useState<PreparationResult | null>(null);
  const [error, setError] = useState("");
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const controller = useRef<AbortController | null>(null);
  const userId = user?.id;
  const departmentId = department?.id;
  useEffect(() => {
    if (!userId || !departmentId) { setSavedAt(null); return; }
    try {
      const key = departmentCacheKey("offline-prepared", { userId, departmentId });
      const raw = localStorage.getItem(key);
      setSavedAt(raw ? (JSON.parse(raw) as { at: number }).at : null);
    } catch { setSavedAt(null); }
  }, [userId, departmentId]);
  useEffect(() => () => controller.current?.abort(), []);
  const start = async () => {
    if (!user || running) return;
    const abort = new AbortController(); controller.current = abort;
    setRunning(true); setError(""); setResult(null); setProgress(null);
    try {
      await refresh();
      const next = await prepareOffline({ can, userId: user.id, signal: abort.signal, report: setProgress,
        preload: (path) => router.preloadRoute({ to: path }),
      });
      setResult(next);
      if (next.complete) setSavedAt(Date.now());
    } catch (e) { setError(e instanceof Error ? e.message : "تعذر تحميل البيانات؛ أعد المحاولة"); }
    finally { setRunning(false); controller.current = null; }
  };
  const pct = result?.complete ? 100 : progress && progress.total > 0 ? Math.min(99, Math.floor(progress.current / progress.total * 100)) : 0;
  return <>
    <Button size="icon" variant="outline" title="تحميل شامل للعمل بدون إنترنت" aria-label="تحميل شامل للعمل بدون إنترنت" onClick={() => setOpen(true)} className="h-8 w-8 shrink-0">
      {running ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Download />}
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent dir="rtl" className="max-h-[85dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-lg">
        <DialogHeader className="text-start sm:text-start">
          <DialogTitle className="pe-6 leading-relaxed">تحميل شامل للعمل بدون إنترنت</DialogTitle>
          <DialogDescription>البيانات والصور والصفحات المسموح لك بعرضها</DialogDescription>
        </DialogHeader>
        {savedAt && <p className="text-xs text-muted-foreground">آخر تحميل كامل: {new Date(savedAt).toLocaleString("ar-SA")}</p>}
        <p className="text-xs leading-6 text-muted-foreground">التحميل الكامل متاح في النسخة المنشورة. إنشاء الصور، الاتصال بـ SAP، وإدارة الحسابات تحتاج إنترنت.</p>
        {(running || progress || result) && <div aria-live="polite" className="space-y-3">
          <div className="flex items-center justify-between gap-3 text-sm"><span className="break-words">{result?.complete ? "اكتمل الحفظ على الجهاز" : progress?.phase ?? "تجهيز التحميل"}</span><strong className="shrink-0 font-mono">{pct}%</strong></div>
          <progress className="h-2 w-full accent-primary" max={100} value={pct} aria-label="تقدم التحميل" />
          <p className="text-xs text-muted-foreground">السجلات المحفوظة: {progress?.rows ?? result?.rows ?? 0}</p>
        </div>}
        {result?.complete && <div role="status" className="flex items-start gap-2 text-sm text-success"><CheckCircle2 className="mt-0.5 size-4 shrink-0" /><p>{result.rows} سجل · {result.images} صورة · {result.pages} صفحة</p></div>}
        {(error || result?.failures.length) ? <div role="alert" className="space-y-2 text-sm text-destructive"><div className="flex items-start gap-2"><AlertTriangle className="size-4 shrink-0" /><span>{error || `لم يكتمل التحميل: ${result?.failures.length} عناصر تحتاج إعادة المحاولة`}</span></div>{result?.failures.slice(0, 5).map((failure, index) => <p className="break-words text-xs" key={index}>{failure}</p>)}{(result?.failures.length ?? 0) > 5 && <p className="text-xs text-muted-foreground">و {(result?.failures.length ?? 0) - 5} عناصر أخرى...</p>}</div> : null}
        {!online && <p className="text-sm text-destructive">اتصل بالإنترنت لتنزيل أحدث نسخة.</p>}
        <div className="flex flex-wrap justify-end gap-2">
          {running ? <Button variant="outline" onClick={() => controller.current?.abort()}><Square />إيقاف التحميل</Button> : <Button disabled={!online || !user} onClick={() => void start()}><Download />{error || result?.failures.length ? "إعادة المحاولة" : "تحميل البيانات والصور"}</Button>}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}