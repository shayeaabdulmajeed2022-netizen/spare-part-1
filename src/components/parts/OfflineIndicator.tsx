import { useEffect, useState } from "react";
import { Wifi, WifiOff, CloudUpload, RefreshCw } from "lucide-react";
import { useSyncState, flushQueue } from "@/lib/offline-queue";
import { OfflinePreparation } from "@/components/parts/OfflinePreparation";
import { Button } from "@/components/ui/button";

function formatSync(at: number | null): string {
  if (!at) return "لا توجد مزامنة بعد";
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** مؤشر الحالة: متصل / غير متصل + آخر مزامنة + العمليات المعلقة. */
export function OfflineIndicator() {
  const [online, setOnline] = useState(true);
  const { pending, syncing, lastSync } = useSyncState();

  useEffect(() => {
    setOnline(navigator.onLine);
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  const title = `${online ? "متصل" : "غير متصل — يتم عرض البيانات المحفوظة"}\nآخر مزامنة: ${formatSync(lastSync)}\nعمليات معلقة: ${pending}`;

  return (
    <span className="inline-flex shrink-0 items-center gap-1.5" title={title}>
      <OfflinePreparation online={online} />
      <span
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-bold ${
          online
            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
            : "bg-destructive/15 text-destructive"
        }`}
      >
        {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
        <span className="hidden sm:inline">{online ? "متصل" : "غير متصل"}</span>
      </span>

      <span className="hidden md:inline text-[10px] font-medium text-muted-foreground" dir="ltr">
        {formatSync(lastSync)}
      </span>

      {pending > 0 && (
        <Button
          type="button"
          onClick={() => void flushQueue()}
          disabled={syncing || !online}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-bold text-amber-600 disabled:opacity-60 dark:text-amber-400"
          title="عمليات مؤجلة بانتظار الاتصال — اضغط للمزامنة الآن"
        >
          {syncing ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <CloudUpload className="h-3.5 w-3.5" />}
          <span>{pending}</span>
        </Button>
      )}
    </span>
  );
}
