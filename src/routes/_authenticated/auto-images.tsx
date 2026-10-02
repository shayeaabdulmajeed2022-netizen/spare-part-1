import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Sparkles, Check, X, RefreshCw, Loader2, ImageOff, ChevronLeft, ChevronRight, Globe, Wand2 } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import { PermissionGate } from "@/components/parts/NoAccess";
import {
  listMaterialsWithoutImages,
  generateMaterialImageSuggestion,
  approveMaterialImage,
} from "@/lib/material-images.functions";

export const Route = createFileRoute("/_authenticated/auto-images")({
  component: () => (
    <PermissionGate permission="image_suggestions_view">
      <AutoImagesPage />
    </PermissionGate>
  ),
  head: () => ({ meta: [
    { title: "اقتراح صور للأصناف — قطع الغيار" },
    { name: "description", content: "اقتراح صور للأصناف بدون صور مع المراجعة والموافقة قبل الحفظ." },
    { property: "og:title", content: "اقتراح صور للأصناف — قطع الغيار" },
    { property: "og:description", content: "اقتراح صور للأصناف بدون صور مع المراجعة والموافقة قبل الحفظ." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ] }),
});

type Item = {
  id: number;
  name: string;
  material_number: string;
  manufacturer_number: string | null;
  description: string | null;
};

type Card = {
  item: Item;
  status: "idle" | "loading" | "ready" | "approved" | "skipped" | "error";
  dataUrl?: string;
  b64?: string;
  source?: "web" | "ai";
  sourceUrl?: string | null;
  contentType?: string;
  error?: string;
};

const PAGE_SIZE = 12;

type Mode = "auto" | "web" | "ai";

function AutoImagesPage() {
  const listFn = useServerFn(listMaterialsWithoutImages);
  const genFn = useServerFn(generateMaterialImageSuggestion);
  const approveFn = useServerFn(approveMaterialImage);

  const [mode, setMode] = useState<Mode>("auto");

  const [cards, setCards] = useState<Card[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(false);

  async function loadPage(nextOffset: number) {
    setLoading(true);
    try {
      const res = await listFn({ data: { limit: PAGE_SIZE, offset: nextOffset } });
      setCards(res.items.map((it) => ({ item: it, status: "idle" })));
      setTotal(res.total);
      setOffset(nextOffset);
    } catch (e: any) {
      alert("فشل تحميل القائمة: " + (e?.message || e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPage(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function suggest(idx: number, overrideMode?: Mode) {
    const useMode = overrideMode ?? mode;
    setCards((cs) => cs.map((c, i) => (i === idx ? { ...c, status: "loading", error: undefined } : c)));
    try {
      const res = await genFn({ data: { materialId: cards[idx].item.id, mode: useMode } });
      setCards((cs) =>
        cs.map((c, i) =>
          i === idx
            ? {
                ...c,
                status: "ready",
                dataUrl: res.dataUrl,
                b64: res.b64,
                source: res.source,
                sourceUrl: res.sourceUrl ?? null,
                contentType: res.contentType,
              }
            : c,
        ),
      );
    } catch (e: any) {
      setCards((cs) =>
        cs.map((c, i) => (i === idx ? { ...c, status: "error", error: e?.message || String(e) } : c)),
      );
    }
  }

  async function suggestAll() {
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].status === "idle" || cards[i].status === "error") {
        // eslint-disable-next-line no-await-in-loop
        await suggest(i);
      }
    }
  }

  async function approve(idx: number) {
    const c = cards[idx];
    if (!c.b64) return;
    setCards((cs) => cs.map((x, i) => (i === idx ? { ...x, status: "loading" } : x)));
    try {
      await approveFn({
        data: { materialId: c.item.id, b64: c.b64, contentType: c.contentType, source: c.source },
      });
      setCards((cs) => cs.map((x, i) => (i === idx ? { ...x, status: "approved" } : x)));
    } catch (e: any) {
      setCards((cs) => cs.map((x, i) => (i === idx ? { ...x, status: "error", error: e?.message || String(e) } : x)));
    }
  }

  function skip(idx: number) {
    setCards((cs) => cs.map((x, i) => (i === idx ? { ...x, status: "skipped", dataUrl: undefined, b64: undefined } : x)));
  }

  const remaining = Math.max(total - offset, 0);
  const pageEnd = Math.min(offset + PAGE_SIZE, total);

  return (
    <div className="min-h-screen bg-background">
      <AppHeader
        title="اقتراح صور للأصناف"
        subtitle="مراجعة الصور المقترحة قبل الإضافة — لن تُحفظ إلا بعد الموافقة"
        accent="purple"
        actions={[
          { label: "اقتراح صور للكل في الصفحة", icon: Sparkles, onClick: suggestAll, highlight: true },
          { label: "تحديث القائمة", icon: RefreshCw, onClick: () => loadPage(offset) },
        ]}
      />

      <main className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="text-sm text-muted-foreground">
            إجمالي الأصناف بدون صور: <span className="font-bold text-foreground">{total}</span>
            {total > 0 && (
              <>
                {" "}
                — عرض <span className="font-bold text-foreground">{offset + 1}</span> إلى{" "}
                <span className="font-bold text-foreground">{pageEnd}</span>
              </>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <div className="flex min-w-0 max-w-full items-center rounded-lg border border-border overflow-hidden text-xs font-semibold">
              {([
                { k: "auto", label: "تلقائي" },
                { k: "web", label: "🌐 الويب فقط" },
                { k: "ai", label: "✨ AI فقط" },
              ] as { k: Mode; label: string }[]).map((opt) => (
                <button
                  key={opt.k}
                  onClick={() => setMode(opt.k)}
                  className={`min-w-0 px-2 py-2 sm:px-3 ${mode === opt.k ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/70"}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              disabled={loading || offset === 0}
              onClick={() => loadPage(Math.max(0, offset - PAGE_SIZE))}
              className="flex items-center gap-1 px-2 py-2 sm:px-3 rounded-lg bg-muted hover:bg-muted/70 text-sm font-semibold disabled:opacity-40"
            >
              <ChevronRight className="w-4 h-4" /> السابق
            </button>
            <button
              disabled={loading || pageEnd >= total}
              onClick={() => loadPage(offset + PAGE_SIZE)}
              className="flex items-center gap-1 px-2 py-2 sm:px-3 rounded-lg bg-muted hover:bg-muted/70 text-sm font-semibold disabled:opacity-40"
            >
              التالي <ChevronLeft className="w-4 h-4" />
            </button>
          </div>
        </div>


        {loading && cards.length === 0 ? (
          <div className="flex items-center justify-center py-20 text-muted-foreground">
            <Loader2 className="w-6 h-6 animate-spin ml-2" /> جارٍ التحميل...
          </div>
        ) : remaining === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-muted-foreground">
            <ImageOff className="w-10 h-10 mb-2" />
            لا توجد أصناف بدون صور 🎉
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {cards.map((c, idx) => (
              <div
                key={c.item.id}
                className="bg-card border border-border rounded-xl shadow-sm overflow-hidden flex flex-col"
              >
                <div className="aspect-square bg-muted relative flex items-center justify-center">
                  {c.dataUrl ? (
                    <img src={c.dataUrl} alt={c.item.name} className="w-full h-full object-contain" />
                  ) : c.status === "loading" ? (
                    <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
                  ) : c.status === "approved" ? (
                    <div className="flex flex-col items-center text-emerald-600 dark:text-emerald-400">
                      <Check className="w-10 h-10" />
                      <span className="text-sm font-bold mt-1">تمت الإضافة</span>
                    </div>
                  ) : c.status === "skipped" ? (
                    <div className="flex flex-col items-center text-muted-foreground">
                      <X className="w-10 h-10" />
                      <span className="text-sm mt-1">تم التخطي</span>
                    </div>
                  ) : (
                    <ImageOff className="w-10 h-10 text-muted-foreground" />
                  )}
                  {c.status === "ready" && c.source && (
                    <span
                      className={`absolute top-2 right-2 text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        c.source === "web"
                          ? "bg-emerald-600 text-white"
                          : "bg-purple-600 text-white"
                      }`}
                      title={c.sourceUrl || undefined}
                    >
                      {c.source === "web" ? "🌐 من الويب" : "✨ AI"}
                    </span>
                  )}
                </div>
                <div className="p-3 flex-1 flex flex-col gap-2">
                  <div className="font-bold text-sm line-clamp-2">{c.item.name}</div>
                  <div className="text-[11px] text-muted-foreground font-mono">
                    {c.item.material_number}
                    {c.item.manufacturer_number ? ` • ${c.item.manufacturer_number}` : ""}
                  </div>
                  {c.error && (
                    <div className="text-[11px] text-destructive bg-destructive/10 rounded p-1.5">{c.error}</div>
                  )}
                  <div className="mt-auto flex flex-wrap gap-1.5 pt-2">
                    {c.status === "idle" || c.status === "skipped" ? (
                      <>
                        <button
                          onClick={() => suggest(idx)}
                          className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-primary text-primary-foreground hover:opacity-90 text-xs font-semibold"
                          title={`اقتراح (${mode === "web" ? "ويب" : mode === "ai" ? "AI" : "تلقائي"})`}
                        >
                          <Sparkles className="w-3.5 h-3.5" /> اقتراح
                        </button>
                        <button
                          onClick={() => suggest(idx, "web")}
                          className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-600/10 hover:bg-emerald-600/20 text-emerald-700 dark:text-emerald-400 text-xs font-semibold"
                          title="من الويب"
                        >
                          <Globe className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => suggest(idx, "ai")}
                          className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-purple-600/10 hover:bg-purple-600/20 text-purple-700 dark:text-purple-400 text-xs font-semibold"
                          title="من AI"
                        >
                          <Wand2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : c.status === "ready" ? (
                      <>
                        <button
                          onClick={() => approve(idx)}
                          className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                        >
                          <Check className="w-3.5 h-3.5" /> موافق
                        </button>
                        <button
                          onClick={() => suggest(idx)}
                          className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-muted hover:bg-muted/70 text-xs font-semibold"
                          title="إعادة التوليد"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => skip(idx)}
                          className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-muted hover:bg-muted/70 text-xs font-semibold"
                          title="تخطي"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : c.status === "loading" ? (
                      <div className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-xs text-muted-foreground">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" /> جاري...
                      </div>
                    ) : c.status === "error" ? (
                      <button
                        onClick={() => suggest(idx)}
                        className="flex-1 flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-primary text-primary-foreground hover:opacity-90 text-xs font-semibold"
                      >
                        <RefreshCw className="w-3.5 h-3.5" /> إعادة المحاولة
                      </button>
                    ) : c.status === "approved" ? (
                      <div className="flex-1 text-center text-xs font-bold text-emerald-600 dark:text-emerald-400">
                        ✓ أضيفت للصنف
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
