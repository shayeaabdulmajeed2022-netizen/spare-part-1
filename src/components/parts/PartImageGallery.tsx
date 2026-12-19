import { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Image as ImageIcon,
  ImageOff,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  X,
} from "lucide-react";

export interface PartImageLightboxState {
  images: string[];
  index: number;
  title: string;
  subtitle?: string;
}

export function PartImageGallery({
  images,
  title,
  english = false,
  variant = "card",
  onOpenLightbox,
  className = "",
}: {
  images: string[];
  title: string;
  english?: boolean;
  variant?: "card" | "compact";
  onOpenLightbox: (index: number) => void;
  className?: string;
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const safeIdx = Math.min(activeIdx, Math.max(0, images.length - 1));
  const currentUrl = images[safeIdx];
  const currentFailed = Boolean(currentUrl && failed[currentUrl]);
  const isCompact = variant === "compact";

  const frameClass = isCompact
    ? "aspect-[16/10] max-h-44"
    : "aspect-[4/3] max-h-60";

  return (
    <div
      className={`overflow-hidden bg-muted/40 ${
        isCompact ? "rounded-lg border border-border" : "border-b border-border"
      } ${className}`}
    >
      <div className={`group relative flex w-full items-center justify-center bg-muted/35 ${frameClass}`}>
        {currentUrl && !currentFailed ? (
          <button
            type="button"
            onClick={() => onOpenLightbox(safeIdx)}
            className={`flex h-full w-full items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
              isCompact ? "p-2" : "p-3"
            }`}
            title={english ? "Click to enlarge" : "اضغط لتكبير الصورة"}
            aria-label={english ? `Enlarge image of ${title}` : `تكبير صورة ${title}`}
          >
            <img
              src={currentUrl}
              alt={`${title} ${safeIdx + 1}`}
              loading="lazy"
              onError={() => setFailed((prev) => ({ ...prev, [currentUrl]: true }))}
              className="max-h-full max-w-full rounded object-contain transition-transform duration-200 group-hover:scale-[1.03]"
            />
            <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-md border border-border/70 bg-background/90 px-2 py-0.5 text-[10px] font-semibold text-foreground shadow-sm backdrop-blur-sm transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
              <ZoomIn className="h-3 w-3 text-primary" />
              <span>{english ? "Zoom" : "تكبير"}</span>
            </span>
          </button>
        ) : (
          <div className="flex flex-col items-center justify-center gap-1.5 py-6 text-muted-foreground">
            <ImageOff className={isCompact ? "h-5 w-5" : "h-7 w-7 opacity-70"} />
            <span className={isCompact ? "text-[10px]" : "text-xs"}>
              {english ? "Image unavailable" : "تعذر تحميل الصورة"}
            </span>
          </div>
        )}

        {images.length > 1 && (
          <>
            <span
              className="pointer-events-none absolute right-2 top-2 rounded-md border border-border/60 bg-background/90 px-1.5 py-0.5 font-mono text-[10px] font-bold text-foreground shadow-sm backdrop-blur-sm"
              dir="ltr"
            >
              {safeIdx + 1} / {images.length}
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveIdx((safeIdx - 1 + images.length) % images.length);
              }}
              aria-label={english ? "Previous image" : "الصورة السابقة"}
              className={`absolute left-1.5 top-1/2 grid -translate-y-1/2 place-items-center rounded-full border border-border/70 bg-background/85 text-foreground shadow-sm backdrop-blur-sm transition hover:bg-background ${
                isCompact ? "h-7 w-7" : "h-8 w-8"
              }`}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveIdx((safeIdx + 1) % images.length);
              }}
              aria-label={english ? "Next image" : "الصورة التالية"}
              className={`absolute right-1.5 top-1/2 grid -translate-y-1/2 place-items-center rounded-full border border-border/70 bg-background/85 text-foreground shadow-sm backdrop-blur-sm transition hover:bg-background ${
                isCompact ? "h-7 w-7" : "h-8 w-8"
              }`}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </>
        )}
      </div>

      {images.length > 1 && (
        <div className={`flex items-center gap-1.5 overflow-x-auto border-t border-border bg-background/75 ${isCompact ? "p-1.5" : "px-3 py-2"}`}>
          {images.map((url, idx) => {
            const active = idx === safeIdx;
            const thumbFailed = Boolean(failed[url]);
            return (
              <button
                key={`${url}-${idx}`}
                type="button"
                onClick={() => setActiveIdx(idx)}
                aria-label={english ? `View image ${idx + 1}` : `عرض الصورة ${idx + 1}`}
                className={`relative shrink-0 overflow-hidden rounded-md border bg-muted transition ${
                  isCompact ? "h-10 w-10" : "h-11 w-11"
                } ${active ? "border-primary ring-2 ring-primary/30" : "border-border opacity-75 hover:opacity-100"}`}
              >
                {thumbFailed ? (
                  <span className="grid h-full w-full place-items-center text-muted-foreground">
                    <ImageOff className="h-3.5 w-3.5" />
                  </span>
                ) : (
                  <img
                    src={url}
                    alt={`${title} ${idx + 1}`}
                    loading="lazy"
                    onError={() => setFailed((prev) => ({ ...prev, [url]: true }))}
                    className="h-full w-full object-contain p-0.5"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PartImagePlaceholder({
  english = false,
  className = "",
}: {
  english?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`flex aspect-[4/3] max-h-60 w-full flex-col items-center justify-center gap-2 border-b border-border bg-muted/35 text-muted-foreground ${className}`}
    >
      <span className="grid h-12 w-12 place-items-center rounded-xl border border-dashed border-border bg-background/70">
        <ImageIcon className="h-6 w-6 opacity-50" />
      </span>
      <p className="text-xs font-medium">{english ? "No image attached" : "لا توجد صورة"}</p>
    </div>
  );
}

export function PartImageLightbox({
  state,
  english = false,
  handleEscape = true,
  onClose,
  onSelectIndex,
}: {
  state: PartImageLightboxState;
  english?: boolean;
  handleEscape?: boolean;
  onClose: () => void;
  onSelectIndex: (idx: number) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const currentUrl = state.images[state.index];
  const currentFailed = Boolean(currentUrl && failed[currentUrl]);
  const hasMultiple = state.images.length > 1;

  useEffect(() => {
    setZoom(1);
  }, [state.index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (handleEscape && e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" && hasMultiple) {
        onSelectIndex((state.index - 1 + state.images.length) % state.images.length);
      } else if (e.key === "ArrowRight" && hasMultiple) {
        onSelectIndex((state.index + 1) % state.images.length);
      } else if (e.key === "+" || e.key === "=") {
        setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(2))));
      } else if (e.key === "-") {
        setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))));
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [handleEscape, hasMultiple, onClose, onSelectIndex, state.images.length, state.index]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={english ? `Image preview: ${state.title}` : `معاينة صورة: ${state.title}`}
      dir={english ? "ltr" : "rtl"}
      className="fixed inset-0 z-[80] flex flex-col bg-black/90 text-white backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex items-center justify-between gap-3 border-b border-white/10 bg-black/60 px-4 py-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold text-white">{state.title}</p>
          <div className="flex items-center gap-2 text-[11px] text-white/70">
            {state.subtitle && (
              <span className="truncate font-mono" dir="ltr">
                {state.subtitle}
              </span>
            )}
            {hasMultiple && (
              <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px]" dir="ltr">
                {state.index + 1} / {state.images.length}
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(2))))}
            disabled={zoom <= 1}
            aria-label={english ? "Zoom out" : "تصغير"}
            title={english ? "Zoom out" : "تصغير"}
            className="grid h-8 w-8 place-items-center rounded-md border border-white/15 bg-white/10 transition hover:bg-white/20 disabled:opacity-40"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <span className="min-w-[2.5rem] text-center font-mono text-[11px] text-white/80" dir="ltr">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(3, Number((z + 0.5).toFixed(2))))}
            disabled={zoom >= 3}
            aria-label={english ? "Zoom in" : "تكبير"}
            title={english ? "Zoom in" : "تكبير"}
            className="grid h-8 w-8 place-items-center rounded-md border border-white/15 bg-white/10 transition hover:bg-white/20 disabled:opacity-40"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          {zoom > 1 && (
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label={english ? "Reset zoom" : "إعادة الضبط"}
              title={english ? "Reset zoom" : "إعادة الضبط"}
              className="grid h-8 w-8 place-items-center rounded-md border border-white/15 bg-white/10 transition hover:bg-white/20"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          {currentUrl && (
            <a
              href={currentUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={english ? "Open original image" : "فتح الصورة الأصلية"}
              title={english ? "Open original image" : "فتح الصورة الأصلية"}
              className="grid h-8 w-8 place-items-center rounded-md border border-white/15 bg-white/10 transition hover:bg-white/20"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={english ? "Close preview" : "إغلاق المعاينة"}
            title={english ? "Close preview" : "إغلاق المعاينة"}
            className="ms-1 grid h-8 w-8 place-items-center rounded-md border border-white/15 bg-white/10 transition hover:bg-white/25"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative flex flex-1 items-center justify-center overflow-auto p-4" onClick={onClose}>
        {hasMultiple && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectIndex((state.index - 1 + state.images.length) % state.images.length);
              }}
              aria-label={english ? "Previous image" : "الصورة السابقة"}
              className="fixed left-3 top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/60 text-white shadow-lg transition hover:bg-black/85 sm:left-5"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectIndex((state.index + 1) % state.images.length);
              }}
              aria-label={english ? "Next image" : "الصورة التالية"}
              className="fixed right-3 top-1/2 z-10 grid h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/60 text-white shadow-lg transition hover:bg-black/85 sm:right-5"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
          </>
        )}

        {currentUrl && !currentFailed ? (
          <img
            src={currentUrl}
            alt={`${state.title} ${state.index + 1}`}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              setZoom((z) => (z > 1 ? 1 : 2));
            }}
            onError={() => setFailed((prev) => ({ ...prev, [currentUrl]: true }))}
            style={{ transform: `scale(${zoom})` }}
            className={`max-h-full max-w-full rounded-lg object-contain shadow-2xl transition-transform duration-200 ${
              zoom > 1 ? "cursor-zoom-out" : "cursor-zoom-in"
            }`}
          />
        ) : (
          <div className="flex flex-col items-center gap-2 text-white/70" onClick={(e) => e.stopPropagation()}>
            <ImageOff className="h-8 w-8" />
            <span className="text-xs">{english ? "Could not load this image" : "تعذر تحميل هذه الصورة"}</span>
          </div>
        )}
      </div>

      {hasMultiple && (
        <div
          className="flex items-center justify-center gap-2 overflow-x-auto border-t border-white/10 bg-black/60 px-4 py-2.5"
          onClick={(e) => e.stopPropagation()}
        >
          {state.images.map((url, idx) => {
            const thumbFailed = Boolean(failed[url]);
            return (
              <button
                key={`${url}-${idx}`}
                type="button"
                onClick={() => onSelectIndex(idx)}
                aria-label={english ? `View image ${idx + 1}` : `عرض الصورة ${idx + 1}`}
                className={`h-12 w-12 shrink-0 overflow-hidden rounded-md border bg-white/5 transition ${
                  idx === state.index
                    ? "border-primary ring-2 ring-primary/60"
                    : "border-white/20 opacity-65 hover:opacity-100"
                }`}
              >
                {thumbFailed ? (
                  <span className="grid h-full w-full place-items-center text-white/60">
                    <ImageOff className="h-4 w-4" />
                  </span>
                ) : (
                  <img
                    src={url}
                    alt={`${state.title} ${idx + 1}`}
                    onError={() => setFailed((prev) => ({ ...prev, [url]: true }))}
                    className="h-full w-full object-contain p-0.5"
                    loading="lazy"
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
