import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Camera, Upload, ScanSearch, Loader2, X, Package, MapPin, Hash, FileText, Activity, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { toast } from "sonner";
import { AppHeader } from "@/components/parts/AppHeader";
import { PermissionGate } from "@/components/parts/NoAccess";
import { imageUrl } from "@/lib/parts-db";
import { visualSearchMaterials } from "@/lib/visual-search.functions";
import { offlineImageSearch, offlineTextSearch } from "@/lib/offline-visual-search";
import { prepareVisualIndex } from "@/lib/visual-index.functions";

export const Route = createFileRoute("/_authenticated/visual-search")({
  head: () => ({
    meta: [
      { title: "البحث الذكي بالصورة — قطع الغيار" },
      { name: "description", content: "ابحث عن قطع الغيار برفع صورة أو التقاطها: مطابقة الصور ثم قراءة النص (OCR) وعرض أقرب الأصناف بنسبة تطابق." },
      { property: "og:title", content: "البحث الذكي بالصورة — قطع الغيار" },
      { property: "og:description", content: "مطابقة الصور و OCR للعثور على الصنف المناسب داخل المخزون." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <PermissionGate permission="visual_search_view">
      <VisualSearchPage />
    </PermissionGate>
  ),
});

type SearchResponse = Awaited<ReturnType<typeof visualSearchMaterials>>;
type ResultItem = SearchResponse["results"][number];

function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}

function scoreColor(n: number) {
  if (n >= 0.85) return "bg-emerald-500";
  if (n >= 0.6) return "bg-amber-500";
  return "bg-muted-foreground";
}

const FIELD_LABELS: Record<string, string> = {
  name: "الاسم",
  material_number: "رقم المادة",
  manufacturer_number: "الرقم المصنعي",
  description: "الوصف",
  image: "تشابه الصورة",
};

function VisualSearchPage() {
  const run = useServerFn(visualSearchMaterials);
  const prepareIndex = useServerFn(prepareVisualIndex);
  const [preview, setPreview] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [stage, setStage] = useState("");
  const [data, setData] = useState<SearchResponse | null>(null);
  const [selected, setSelected] = useState<ResultItem | null>(null);
  const [textQuery, setTextQuery] = useState("");
  const uploadRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const toDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("تعذر قراءة الصورة"));
      reader.readAsDataURL(file);
    });

  const shrink = (dataUrl: string) =>
    new Promise<string>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const max = 1024;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(dataUrl);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.85));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });

  const handleFile = async (file?: File | null) => {
    if (!file) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    try {
      setSelected(null);
      setData(null);
      const raw = await toDataUrl(file);
      const small = await shrink(raw);
      setPreview(small);
      setLoading(true);
      setStage("جاري تحليل الصورة...");
      const offline = typeof navigator !== "undefined" && !navigator.onLine;
      if (offline) {
        setStage("بدون إنترنت — المطابقة مع الصور المحفوظة على الجهاز...");
        const results = await offlineImageSearch(small);
        setData({
          ocrText: "",
          visualDescription: "قراءة النص (OCR) غير متاحة بدون إنترنت — تمت المطابقة بالصور المحفوظة محلياً.",
          results,
        } as unknown as SearchResponse);
        if (!results.length) toast.info("لا توجد صور مشابهة محفوظة — جرّب البحث بالنص أدناه");
        return;
      }
      setStage("جاري تجهيز فهرس صور المواد...");
      let ready = false;
      for (let batch = 0; batch < 100; batch++) {
        const progress = await prepareIndex();
        setStage(`جاري فهرسة الصور: ${progress.completed} / ${progress.total}`);
        if (progress.ready) { ready = true; break; }
        await new Promise((resolve) => setTimeout(resolve, progress.busy ? 3000 : 1000));
      }
      if (!ready) throw new Error("حُفظ تقدم فهرسة الصور؛ ارفع الصورة مجددًا لاستكمال الصور المتبقية");
      setStage("جاري المطابقة الدقيقة للشكل...");
      const res = await run({ data: { dataUrl: small } });
      setData(res);
      if (!res.results.length) toast.info("لم يتم العثور على أصناف مشابهة");
    } catch (e: any) {
      toast.error(e?.message ?? "فشل البحث بالصورة");
    } finally {
      timers.forEach(clearTimeout);
      setStage("");
      setLoading(false);
    }
  };

  /** بحث نصي يعمل دائماً من النسخة المحفوظة على الجهاز. */
  const handleTextSearch = async () => {
    const q = textQuery.trim();
    if (!q) return;
    setLoading(true);
    setSelected(null);
    setStage("البحث في البيانات المحفوظة على الجهاز...");
    try {
      const results = await offlineTextSearch(q);
      setData({ ocrText: q, visualDescription: "بحث نصي من البيانات المحفوظة على الجهاز.", results } as unknown as SearchResponse);
      if (!results.length) toast.info("لا توجد نتائج مطابقة");
    } catch (e: any) {
      toast.error(e?.message ?? "فشل البحث");
    } finally {
      setStage("");
      setLoading(false);
    }
  };

  const reset = () => {
    setPreview(null);
    setData(null);
    setSelected(null);
    setTextQuery("");
    if (uploadRef.current) uploadRef.current.value = "";
    if (cameraRef.current) cameraRef.current.value = "";
  };

  return (
    <div className="min-h-screen bg-background">
      <AppHeader
        title="البحث الذكي بالصورة"
        subtitle="ارفع صورة القطعة أو التقطها — مطابقة الصور ثم قراءة النص (OCR)"
        accent="indigo"
      />

      <main className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Uploader */}
        <section className="bg-card border border-border rounded-2xl shadow-sm p-5 sm:p-6">
          <div className="flex flex-col lg:flex-row gap-6">
            <div className="flex-1 space-y-4">
              <div className="flex items-center gap-2 text-foreground">
                <ScanSearch className="w-5 h-5 text-indigo-500" />
                <h2 className="text-lg font-bold">ابحث عن قطعة بالصورة</h2>
              </div>
              <p className="text-sm text-muted-foreground leading-6">
                يقارن النظام صورتك بصور الأصناف المخزّنة، وإذا لم يجد تطابقًا مناسبًا يقرأ النص المكتوب على القطعة
                (أرقام وكتابة عربية/إنجليزية) ويصحّح أخطاء القراءة الشائعة ثم يبحث في الاسم ورقم المادة والرقم المصنعي والوصف.
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => cameraRef.current?.click()}
                  disabled={loading}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow hover:bg-indigo-700 disabled:opacity-60"
                >
                  <Camera className="w-4 h-4" /> التقاط صورة
                </button>
                <button
                  type="button"
                  onClick={() => uploadRef.current?.click()}
                  disabled={loading}
                  className="inline-flex items-center gap-2 rounded-xl border border-border bg-background px-5 py-2.5 text-sm font-semibold text-foreground hover:bg-muted disabled:opacity-60"
                >
                  <Upload className="w-4 h-4" /> رفع صورة
                </button>
                {preview && (
                  <button
                    type="button"
                    onClick={reset}
                    className="inline-flex items-center gap-2 rounded-xl border border-border px-4 py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted"
                  >
                    <X className="w-4 h-4" /> مسح
                  </button>
                )}
              </div>
              <input ref={uploadRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />

              {/* بحث نصي يعمل حتى بدون إنترنت */}
              <div className="flex flex-wrap gap-2 pt-1">
                <input
                  value={textQuery}
                  onChange={(e) => setTextQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") void handleTextSearch(); }}
                  placeholder="أو ابحث بالنص: الاسم / رقم المادة / الرقم المصنعي (يعمل بدون إنترنت)"
                  className="flex-1 min-w-[220px] rounded-xl border border-border bg-background px-4 py-2.5 text-sm text-foreground"
                />
                <button
                  type="button"
                  onClick={() => void handleTextSearch()}
                  disabled={loading || !textQuery.trim()}
                  className="inline-flex items-center gap-2 rounded-xl border border-border bg-muted px-4 py-2.5 text-sm font-semibold text-foreground hover:bg-muted/70 disabled:opacity-60"
                >
                  <ScanSearch className="w-4 h-4" /> بحث
                </button>
              </div>


              {data && (
                <div className="rounded-xl bg-muted/50 border border-border p-4 text-sm space-y-1">
                  <div className="font-semibold text-foreground">النص المقروء من الصورة (OCR)</div>
                  <div className="font-mono text-indigo-600 dark:text-indigo-400 break-all" dir="ltr">
                    {data.ocrText || "— لا يوجد نص واضح —"}
                  </div>
                  {data.visualDescription && (
                    <div className="text-muted-foreground pt-1" dir="ltr">{data.visualDescription}</div>
                  )}
                </div>
              )}
            </div>

            <div className="w-full lg:w-72 shrink-0">
              <div className="aspect-square rounded-2xl border-2 border-dashed border-border bg-muted/40 overflow-hidden flex items-center justify-center">
                {preview ? (
                  <img src={preview} alt="الصورة المرفوعة" className="w-full h-full object-contain" />
                ) : (
                  <div className="text-center text-muted-foreground p-6">
                    <Camera className="w-10 h-10 mx-auto mb-2 opacity-60" />
                    <p className="text-sm">لم تُختر صورة بعد</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </section>

        {loading && (
          <div className="bg-card border border-border rounded-2xl p-10 text-center">
            <Loader2 className="w-8 h-8 animate-spin text-indigo-500 mx-auto" />
            <p className="mt-3 text-sm font-semibold text-foreground">{stage || "جاري تحليل الصورة..."}</p>
            <p className="mt-1 text-xs text-muted-foreground">الشكل والأبعاد أولاً، ثم النص — واختلاف اللون لا يمنع التطابق</p>
          </div>
        )}

        {/* Results */}
        {!loading && data && (
          <section className="space-y-3">
            <h3 className="text-base font-bold text-foreground">
              نتائج البحث {data.results.length > 0 && <span className="text-muted-foreground font-normal">({data.results.length})</span>}
            </h3>
            {data.results.length === 0 && (
              <div className="bg-card border border-border rounded-2xl p-8 text-center text-muted-foreground">
                لم يتم العثور على أصناف مشابهة. جرّب صورة أوضح للقطعة كاملة.
              </div>
            )}
            <ol className="space-y-3">
              {data.results.map((r, idx) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(r)}
                    className="w-full text-right bg-card border border-border rounded-2xl p-4 shadow-sm hover:shadow-md hover:border-indigo-400 transition flex items-center gap-4"
                  >
                    <span className="w-8 h-8 shrink-0 rounded-lg bg-muted flex items-center justify-center text-sm font-bold text-muted-foreground">
                      {idx + 1}
                    </span>
                    <span className="w-16 h-16 shrink-0 rounded-xl bg-muted overflow-hidden flex items-center justify-center">
                      {r.images[0] ? (
                        <img src={imageUrl(r.images[0])} alt={r.name} className="w-full h-full object-contain" loading="lazy" />
                      ) : (
                        <Package className="w-6 h-6 text-muted-foreground" />
                      )}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="block font-bold text-foreground whitespace-normal break-words">{r.name || "بدون اسم"}</span>
                      <span className="block text-xs text-muted-foreground font-mono truncate" dir="ltr">
                        {r.material_number}{r.manufacturer_number ? ` • ${r.manufacturer_number}` : ""}
                      </span>
                      {r.description && (
                        <span className="block text-xs text-muted-foreground whitespace-normal break-words">{r.description}</span>
                      )}
                      <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                        <span className="inline-flex items-center gap-1 text-muted-foreground"><MapPin className="w-3 h-3" />{r.location || "—"}</span>
                        <span className={`inline-flex items-center gap-1 font-semibold ${r.quantity > 0 ? "text-success" : "text-destructive"}`}><Package className="w-3 h-3" />الكمية: {r.quantity}</span>
                      </span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        {r.matchedFields.map((f) => (
                          <span key={f} className="text-[11px] rounded-full bg-muted px-2 py-0.5 text-muted-foreground">
                            {FIELD_LABELS[f] ?? f}
                          </span>
                        ))}
                        {r.imageScore !== null && (
                          <span className="text-[11px] rounded-full bg-indigo-500/10 px-2 py-0.5 text-indigo-600 dark:text-indigo-400">
                            تشابه صورة {pct(r.imageScore)}
                          </span>
                        )}
                      </span>
                      {r.reasons.length > 0 && (
                        <span className="mt-1 block text-[11px] leading-5 text-muted-foreground">
                          {r.reasons.slice(0, 3).join("  ")}
                        </span>
                      )}
                    </span>
                    <span className="w-20 sm:w-24 shrink-0 text-center">
                      <span className="block text-lg font-extrabold text-foreground">{pct(r.imageScore ?? r.score)}</span>
                      <span className="mt-1 block h-1.5 w-full rounded-full bg-muted overflow-hidden">
                        <span className={`block h-full ${scoreColor(r.score)}`} style={{ width: pct(r.score) }} />
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        )}
      </main>

      {/* Detail card */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setSelected(null)}>
          <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-4 p-5 border-b border-border">
              <div>
                <h3 className="text-lg font-bold text-foreground">{selected.name || "بدون اسم"}</h3>
                <p className="text-xs text-muted-foreground">نسبة التطابق: {pct(selected.score)}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="p-2 rounded-lg hover:bg-muted">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="aspect-square rounded-xl bg-muted overflow-hidden flex items-center justify-center">
                  {selected.images[0] ? (
                    <img src={imageUrl(selected.images[0])} alt={selected.name} className="w-full h-full object-contain" />
                  ) : (
                    <Package className="w-12 h-12 text-muted-foreground" />
                  )}
                </div>
                <dl className="space-y-3 text-sm">
                  <div className="flex items-start gap-2">
                    <Hash className="w-4 h-4 mt-0.5 text-muted-foreground" />
                    <div>
                      <dt className="text-xs text-muted-foreground">Material Number</dt>
                      <dd className="font-mono font-semibold text-foreground" dir="ltr">{selected.material_number}</dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <FileText className="w-4 h-4 mt-0.5 text-muted-foreground" />
                    <div>
                      <dt className="text-xs text-muted-foreground">Manufacturer Part Number</dt>
                      <dd className="font-mono font-semibold text-foreground" dir="ltr">{selected.manufacturer_number || "—"}</dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <Package className="w-4 h-4 mt-0.5 text-muted-foreground" />
                    <div>
                      <dt className="text-xs text-muted-foreground">الكمية الحالية</dt>
                      <dd className={`font-bold ${selected.quantity > 0 ? "text-emerald-600" : "text-destructive"}`}>{selected.quantity}</dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <MapPin className="w-4 h-4 mt-0.5 text-muted-foreground" />
                    <div>
                      <dt className="text-xs text-muted-foreground">الموقع</dt>
                      <dd className="font-semibold text-foreground">{selected.location || "—"}</dd>
                    </div>
                  </div>
                </dl>
              </div>

              <div>
                <div className="text-xs text-muted-foreground mb-1">الوصف</div>
                <p className="text-sm text-foreground leading-6 whitespace-pre-wrap">{selected.description || "—"}</p>
              </div>

              <div className="rounded-xl border border-border p-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground mb-2">
                  <Activity className="w-4 h-4 text-indigo-500" /> آخر حركة
                </div>
                {selected.lastMovement ? (
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <span className={`inline-flex items-center gap-1 font-bold ${selected.lastMovement.change > 0 ? "text-emerald-600" : "text-destructive"}`}>
                      {selected.lastMovement.change > 0 ? <ArrowUpRight className="w-4 h-4" /> : <ArrowDownRight className="w-4 h-4" />}
                      {selected.lastMovement.change > 0 ? "+" : ""}{selected.lastMovement.change}
                    </span>
                    <span className="text-muted-foreground">
                      من {selected.lastMovement.quantity_before} إلى {selected.lastMovement.quantity_after}
                    </span>
                    {selected.lastMovement.reason && <span className="text-muted-foreground">• {selected.lastMovement.reason}</span>}
                    <span className="text-xs text-muted-foreground font-mono" dir="ltr">
                      {new Date(selected.lastMovement.created_at).toLocaleString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">لا توجد حركة مسجّلة لهذا الصنف.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
