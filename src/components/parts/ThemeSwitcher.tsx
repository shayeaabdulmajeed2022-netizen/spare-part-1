import { Link } from "@tanstack/react-router";
import { Check, Palette, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useTheme, type ThemeDefinition } from "@/lib/theme-context";

function SwatchStrip({ swatches }: { swatches: ThemeDefinition["swatches"] }) {
  return (
    <span
      className="inline-flex shrink-0 items-center overflow-hidden rounded-md border border-border shadow-xs"
      aria-hidden="true"
    >
      <span className="h-4 w-2.5" style={{ backgroundColor: swatches.sidebar }} />
      <span className="h-4 w-2.5" style={{ backgroundColor: swatches.bg }} />
      <span className="h-4 w-3.5" style={{ backgroundColor: swatches.primary }} />
      <span className="h-4 w-2.5" style={{ backgroundColor: swatches.accent }} />
    </span>
  );
}

/**
 * Compact header popover switcher — available to ALL users (guests & authenticated)
 * with zero permission checks. Switches instantly offline-first.
 */
export function ThemeSwitcherButton({
  english = false,
  showSettingsLink = true,
}: {
  english?: boolean;
  showSettingsLink?: boolean;
}) {
  const { theme, setTheme, themes, currentTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <Button
        variant="ghost"
        size="icon"
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={english ? "Switch visual theme" : "تبديل الستايل اللوني"}
        title={
          english
            ? `Theme: ${currentTheme.nameEn}`
            : `الستايل: ${currentTheme.nameAr}`
        }
        className="relative shrink-0"
      >
        <Palette className="h-5 w-5" />
        <span
          className="absolute bottom-1.5 end-1.5 h-2 w-2 rounded-full border border-background"
          style={{ backgroundColor: currentTheme.swatches.primary }}
          aria-hidden="true"
        />
      </Button>

      {open && (
        <div
          role="menu"
          dir={english ? "ltr" : "rtl"}
          aria-label={english ? "Choose theme" : "اختر ستايل التطبيق"}
          className="absolute end-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl animate-in fade-in zoom-in-95 duration-150"
        >
          <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
            <span className="text-xs font-bold text-foreground">
              {english ? "App Theme" : "ستايل التطبيق"}
            </span>
            <span className="text-[11px] font-medium text-muted-foreground">
              {english ? "Instant · Offline" : "فوري · محلي"}
            </span>
          </div>

          <div className="space-y-1 p-1.5">
            {themes.map((item) => {
              const active = item.id === theme;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => {
                    setTheme(item.id);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start transition ${
                    active
                      ? "bg-accent text-accent-foreground ring-1 ring-primary/35"
                      : "hover:bg-muted text-popover-foreground"
                  }`}
                >
                  <SwatchStrip swatches={item.swatches} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">
                      {english ? item.nameEn : item.nameAr}
                    </p>
                    <p className="truncate text-[10px] text-muted-foreground">
                      {english ? item.badgeEn : item.badgeAr}
                    </p>
                  </div>
                  {active && (
                    <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                      <Check className="h-3 w-3" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {showSettingsLink && (
            <div className="border-t border-border p-1.5">
              <Link
                to="/settings"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>
                  {english ? "Preview all themes & settings" : "معاينة جميع الستايلات والإعدادات"}
                </span>
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Full visual preview cards grid for the /settings page — one-click live switch.
 */
export function ThemePreviewGrid({ english = false }: { english?: boolean }) {
  const { theme, setTheme, themes } = useTheme();

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {themes.map((item) => {
        const active = item.id === theme;
        const s = item.swatches;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={active}
            onClick={() => setTheme(item.id)}
            className={`group flex flex-col overflow-hidden rounded-xl border bg-surface text-start transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
              active
                ? "border-primary ring-2 ring-primary/30 shadow-md"
                : "border-border hover:border-primary/50 hover:shadow-sm"
            }`}
          >
            {/* Mini-UI Live Preview Frame */}
            <div
              className="flex h-32 w-full overflow-hidden border-b border-border"
              style={{ backgroundColor: s.bg }}
              dir={english ? "ltr" : "rtl"}
            >
              {/* Mini Sidebar */}
              <div
                className="flex w-12 shrink-0 flex-col gap-1.5 p-2"
                style={{ backgroundColor: s.sidebar, borderInlineEnd: `1px solid ${s.border}` }}
              >
                <span
                  className="h-4 w-full rounded"
                  style={{ backgroundColor: s.primary }}
                />
                <span
                  className="h-2 w-full rounded opacity-45"
                  style={{ backgroundColor: item.id === "clean-light" ? "#64748b" : "#cbd5e1" }}
                />
                <span
                  className="h-2 w-4/5 rounded opacity-30"
                  style={{ backgroundColor: item.id === "clean-light" ? "#64748b" : "#cbd5e1" }}
                />
                <span
                  className="h-2 w-full rounded opacity-30"
                  style={{ backgroundColor: item.id === "clean-light" ? "#64748b" : "#cbd5e1" }}
                />
              </div>

              {/* Mini Content Area */}
              <div className="flex flex-1 flex-col gap-2 p-2.5">
                {/* Mini Top Bar */}
                <div
                  className="flex items-center justify-between rounded-md px-2 py-1"
                  style={{ backgroundColor: s.surface, border: `1px solid ${s.border}` }}
                >
                  <span
                    className="h-2 w-12 rounded"
                    style={{ backgroundColor: s.text, opacity: 0.75 }}
                  />
                  <span
                    className="h-3 w-7 rounded"
                    style={{ backgroundColor: s.primary }}
                  />
                </div>

                {/* Mini Cards Row */}
                <div className="grid grid-cols-2 gap-1.5">
                  <div
                    className="rounded-md p-1.5"
                    style={{ backgroundColor: s.surface, border: `1px solid ${s.border}` }}
                  >
                    <span
                      className="block h-1.5 w-8 rounded"
                      style={{ backgroundColor: s.text, opacity: 0.45 }}
                    />
                    <span
                      className="mt-1.5 block h-2.5 w-6 rounded"
                      style={{ backgroundColor: s.primary }}
                    />
                  </div>
                  <div
                    className="rounded-md p-1.5"
                    style={{ backgroundColor: s.accent, border: `1px solid ${s.border}` }}
                  >
                    <span
                      className="block h-1.5 w-9 rounded"
                      style={{ backgroundColor: s.text, opacity: 0.6 }}
                    />
                    <span
                      className="mt-1.5 block h-2 w-5 rounded"
                      style={{ backgroundColor: s.text, opacity: 0.35 }}
                    />
                  </div>
                </div>

                {/* Mini Table Strip */}
                <div
                  className="mt-auto flex flex-col gap-1 rounded-md p-1.5"
                  style={{ backgroundColor: s.surface, border: `1px solid ${s.border}` }}
                >
                  <div className="flex items-center justify-between">
                    <span className="h-1.5 w-14 rounded" style={{ backgroundColor: s.text, opacity: 0.5 }} />
                    <span className="h-1.5 w-6 rounded" style={{ backgroundColor: s.primary, opacity: 0.8 }} />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="h-1.5 w-10 rounded" style={{ backgroundColor: s.text, opacity: 0.3 }} />
                    <span className="h-1.5 w-5 rounded" style={{ backgroundColor: s.text, opacity: 0.25 }} />
                  </div>
                </div>
              </div>
            </div>

            {/* Card Footer Info */}
            <div className="flex flex-1 flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-bold text-foreground">
                    {english ? item.nameEn : item.nameAr}
                  </h3>
                  <p className="font-mono text-[10px] text-muted-foreground" dir="ltr">
                    {item.id}
                  </p>
                </div>
                {active ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-foreground">
                    <Check className="h-3 w-3" />
                    <span>{english ? "Active" : "مُفعّل"}</span>
                  </span>
                ) : (
                  <span className="shrink-0 rounded-md border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                    {english ? item.badgeEn : item.badgeAr}
                  </span>
                )}
              </div>

              <p className="text-xs leading-relaxed text-muted-foreground">
                {english ? item.descEn : item.descAr}
              </p>

              <div className="mt-auto flex items-center justify-between pt-2">
                <SwatchStrip swatches={s} />
                <span className="text-xs font-semibold text-primary group-hover:underline">
                  {active
                    ? english
                      ? "Applied"
                      : "مطبّق حالياً"
                    : english
                    ? "Apply theme"
                    : "تطبيق الستايل"}
                </span>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}
