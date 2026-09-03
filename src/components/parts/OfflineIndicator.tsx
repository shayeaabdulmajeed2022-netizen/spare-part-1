import { useEffect, useState } from "react";
import { Wifi, WifiOff, CloudUpload } from "lucide-react";
import { useQueueCount, flushQueue } from "@/lib/offline-queue";


/** Live online/offline badge. Shows a compact pill; expands on wider screens. */
export function OfflineIndicator() {
  const [online, setOnline] = useState(true);
  const [justReconnected, setJustReconnected] = useState(false);
  const pending = useQueueCount();


  useEffect(() => {
    setOnline(navigator.onLine);
    const goOnline = () => {
      setOnline(true);
      setJustReconnected(true);
      window.setTimeout(() => setJustReconnected(false), 4000);
    };
    const goOffline = () => setOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  if (online && !justReconnected && !pending) return null;

  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {(!online || justReconnected) && (
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[11px] font-bold ${
            online
              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
              : "bg-destructive/15 text-destructive"
          }`}
          title={online ? "تم الاتصال — البيانات محدثة" : "غير متصل — يتم عرض البيانات المحفوظة"}
        >
          {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          <span className="hidden xs:inline sm:inline">{online ? "تم الاتصال" : "غير متصل"}</span>
        </span>
      )}
      {pending > 0 && (
        <button
          type="button"
          onClick={() => void flushQueue()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-bold text-amber-600 dark:text-amber-400"
          title="عمليات مؤجلة بانتظار الاتصال — اضغط للمزامنة الآن"
        >
          <CloudUpload className="h-3.5 w-3.5" />
          <span>{pending}</span>
        </button>
      )}
    </span>
  );

}
