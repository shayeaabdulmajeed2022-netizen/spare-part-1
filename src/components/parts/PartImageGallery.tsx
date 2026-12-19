import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  ImageOff,
  RotateCcw,
  RotateCw,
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
        <div
          className={`flex items-center gap-1.5 overflow-x-auto border-t border-border bg-background/75 ${
            isCompact ? "p-1.5" : "px-3 py-2"
          }`}
        >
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

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const clampZoom = (v: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(v.toFixed(2))));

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
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const currentUrl = state.images[state.index];
  const currentFailed = Boolean(currentUrl && failed[currentUrl]);
  const hasMultiple = state.images.length > 1;
  const isModified = zoom > 1 || rotation !== 0 || pan.x !== 0 || pan.y !== 0;

  const resetView = useCallback(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, []);

  const applyZoom = useCallback((nextZoom: number) => {
    const clamped = clampZoom(nextZoom);
    setZoom(clamped);
    if (clamped <= 1) setPan({ x: 0, y: 0 });
  }, []);

  useEffect(() => {
    resetView();
  }, [state.index, resetView]);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (handleEscape && e.key === "Escape") {
        onClose();
      } else if (e.key === "ArrowLeft" && hasMultiple) {
        onSelectIndex((state.index - 1 + state.images.length) % state.images.length);
      } else if (e.key === "ArrowRight" && hasMultiple) {
        onSelectIndex((state.index + 1) % state.images.length);
      } else if (e.key === "+" || e.key === "=") {
        applyZoom(zoom + 0.5);
      } else if (e.key === "-") {
        applyZoom(zoom - 0.5);
      } else if (e.key === "0") {
        resetView();
      } else if (e.key.toLowerCase() === "r") {
        setRotation((r) => (r + 90) % 360);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [applyZoom, handleEscape, hasMultiple, onClose, onSelectIndex, resetView, state.images.length, state.index, zoom]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el || currentFailed || !currentUrl) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      applyZoom(zoom + (e.deltaY < 0 ? 0.35 : -0.35));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [applyZoom, currentFailed, currentUrl, zoom]);

  const handlePointerDown = (e: React.PointerEvent<HTMLImageElement>) => {
    if (zoom <= 1) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: pan.x,
      originY: pan.y,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    setPan({
      x: drag.originX + (e.clientX - drag.startX),
      y: drag.originY + (e.clientY - drag.startY),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLImageElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      dragRef.current = null;
      setDragging(false);
    }
  };

  const modal = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={english ? `Image preview: ${state.title}` : `معاينة صورة: ${state.title}`}
      dir={english ? "ltr" : "rtl"}
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/55 p-3 backdrop-blur-sm animate-in fade-in duration-150 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-card text-card-foreground shadow-2xl animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-bold text-foreground sm:text-base">{state.title}</h3>
            <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
              {state.subtitle && (
                <span className="truncate font-mono" dir="ltr">
                  {state.subtitle}
                </span>
              )}
              {hasMultiple && (
                <span
                  className="shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-foreground"
                  dir="ltr"
                >
                  {state.index + 1} / {state.images.length}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => applyZoom(zoom - 0.5)}
              disabled={zoom <= MIN_ZOOM}
              aria-label={english ? "Zoom out" : "تصغير"}
              title={english ? "Zoom out (-)" : "تصغير (-)"}
              className="grid h-8 w-8 place-items-center rounded-lg border border-border bg-background text-foreground transition hover:bg-muted disabled:opacity-40"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => applyZoom(zoom > 1 ? 1 : 2)}
              title={english ? "Toggle zoom" : "تبديل التكبير"}
              className="min-w-[3.1rem] rounded-lg border border-border bg-muted/60 px-2 py-1 text-center font-mono text-xs font-semibold text-foreground transition hover:bg-muted"
              dir="ltr"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => applyZoom(zoom + 0.5)}
              disabled={zoom >= MAX_ZOOM}
              aria-label={english ? "Zoom in" : "تكبير"}
              title={english ? "Zoom in (+)" : "تكبير (+)"}
              className="grid h-8 w-8 place-items-center rounded-lg border border-border bg-background text-foreground transition hover:bg-muted disabled:opacity-40"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setRotation((r) => (r + 90) % 360)}
              aria-label={english ? "Rotate image" : "تدوير الصورة"}
              title={english ? "Rotate 90° (R)" : "تدوير 90° (R)"}
              className="grid h-8 w-8 place-items-center rounded-lg border border-border bg-background text-foreground transition hover:bg-muted"
            >
              <RotateCw className="h-4 w-4" />
            </button>
            {isModified && (
              <button
                type="button"
                onClick={resetView}
                aria-label={english ? "Reset view" : "إعادة الضبط"}
                title={english ? "Reset view (0)" : "إعادة الضبط (0)"}
                className="grid h-8 w-8 place-items-center rounded-lg border border-border bg-background text-foreground transition hover:bg-muted"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={english ? "Close preview" : "إغلاق المعاينة"}
              title={english ? "Close (Esc)" : "إغلاق (Esc)"}
              className="ms-1 grid h-8 w-8 place-items-center rounded-lg border border-border bg-muted/70 text-foreground transition hover:bg-destructive hover:text-destructive-foreground hover:border-destructive"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div
          ref={stageRef}
          className="relative flex min-h-[16rem] flex-1 select-none items-center justify-center overflow-hidden bg-muted/45 p-4 sm:min-h-[22rem] sm:p-6"
        >
          {hasMultiple && (
            <>
              <button
                type="button"
                onClick={() => onSelectIndex((state.index - 1 + state.images.length) % state.images.length)}
                aria-label={english ? "Previous image" : "الصورة السابقة"}
                className="absolute left-3 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full border border-border bg-background/90 text-foreground shadow-md backdrop-blur-sm transition hover:bg-background"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => onSelectIndex((state.index + 1) % state.images.length)}
                aria-label={english ? "Next image" : "الصورة التالية"}
                className="absolute right-3 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full border border-border bg-background/90 text-foreground shadow-md backdrop-blur-sm transition hover:bg-background"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          )}

          {currentUrl && !currentFailed ? (
            <img
              src={currentUrl}
              alt={`${state.title} ${state.index + 1}`}
              draggable={false}
              onDoubleClick={() => applyZoom(zoom > 1 ? 1 : 2)}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onError={() => setFailed((prev) => ({ ...prev, [currentUrl]: true }))}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
              }}
              className={`max-h-[60dvh] max-w-full rounded-xl bg-background object-contain shadow-lg ${
                dragging ? "transition-none cursor-grabbing" : "transition-transform duration-200"
              } ${zoom > 1 ? (dragging ? "" : "cursor-grab") : "cursor-zoom-in"}`}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 text-muted-foreground">
              <ImageOff className="h-9 w-9 opacity-60" />
              <span className="text-sm">{english ? "Could not load this image" : "تعذر تحميل هذه الصورة"}</span>
            </div>
          )}

          {currentUrl && !currentFailed && (
            <span className="pointer-events-none absolute bottom-2.5 right-3 hidden rounded-md border border-border/70 bg-background/85 px-2 py-0.5 text-[10px] text-muted-foreground shadow-sm backdrop-blur-sm sm:inline">
              {zoom > 1
                ? english
                  ? "Drag to pan · Double-click to reset"
                  : "اسحب لتحريك الصورة · نقر مزدوج للعودة"
                : english
                ? "Scroll or double-click to zoom"
                : "مرّر أو انقر مرتين للتكبير"}
            </span>
          )}
        </div>

        {hasMultiple && (
          <div className="flex items-center justify-center gap-2 overflow-x-auto border-t border-border bg-card px-4 py-2.5">
            {state.images.map((url, idx) => {
              const thumbFailed = Boolean(failed[url]);
              return (
                <button
                  key={`${url}-${idx}`}
                  type="button"
                  onClick={() => onSelectIndex(idx)}
                  aria-label={english ? `View image ${idx + 1}` : `عرض الصورة ${idx + 1}`}
                  className={`h-12 w-12 shrink-0 overflow-hidden rounded-lg border bg-muted/50 transition ${
                    idx === state.index
                      ? "border-primary ring-2 ring-primary/35"
                      : "border-border opacity-70 hover:opacity-100"
                  }`}
                >
                  {thumbFailed ? (
                    <span className="grid h-full w-full place-items-center text-muted-foreground">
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
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(modal, document.body);
}
