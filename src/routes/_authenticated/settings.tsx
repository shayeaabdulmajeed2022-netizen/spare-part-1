import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { CheckCircle2, Globe, Palette, ShieldCheck, WifiOff } from "lucide-react";
import { AppHeader } from "@/components/parts/AppHeader";
import { ThemePreviewGrid } from "@/components/parts/ThemeSwitcher";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/lib/theme-context";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [{ title: "الإعدادات والمظهر — إدارة قطع الغيار" }],
  }),
  component: SettingsPage,
});

function SettingsPage() {
  const { currentTheme } = useTheme();
  const [english, setEnglish] = useState(false);

  useEffect(() => {
    const syncLang = () => setEnglish(document.documentElement.lang === "en");
    syncLang();
    window.addEventListener("app-language-change", syncLang);
    return () => window.removeEventListener("app-language-change", syncLang);
  }, []);

  const setLanguage = (nextEnglish: boolean) => {
    setEnglish(nextEnglish);
    document.documentElement.lang = nextEnglish ? "en" : "ar";
    document.documentElement.dir = nextEnglish ? "ltr" : "rtl";
    try {
      localStorage.setItem("app-language", nextEnglish ? "en" : "ar");
    } catch {
      /* Storage blocked — language still switches in-memory. */
    }
    window.dispatchEvent(new Event("app-language-change"));
  };

  return (
    <div className="min-h-screen bg-background text-foreground" dir={english ? "ltr" : "rtl"}>
      <AppHeader
        title="الإعدادات والمظهر"
        subtitle="تخصيص الستايل اللوني ولغة الواجهة — متاح لجميع المستخدمين"
      />

      <main className="mx-auto max-w-[1600px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Themes Preview Section */}
        <section className="space-y-5 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
                <Palette className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-base font-bold text-foreground sm:text-lg">
                  {english ? "Appearance & Multi-Theme System" : "مظهر التطبيق ونظام تعدد الستايلات"}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {english
                    ? "Switch instantly between 4 industrial themes with zero reload. Available to all users."
                    : "بدّل فوراً بين 4 ستايلات صناعية احترافية بدون إعادة تحميل الصفحة. متاحة لجميع المستخدمين."}
                </p>
              </div>
            </div>

            <div className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-1.5 text-xs font-medium text-foreground">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: currentTheme.swatches.primary }}
              />
              <span>
                {english ? `Active: ${currentTheme.nameEn}` : `الستايل الحالي: ${currentTheme.nameAr}`}
              </span>
            </div>
          </div>

          <ThemePreviewGrid english={english} />

          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-muted/35 px-4 py-3 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
              <WifiOff className="h-4 w-4 text-primary" />
              {english ? "Offline-First persistence" : "حفظ محلي يعمل بدون إنترنت"}
            </span>
            <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
              <ShieldCheck className="h-4 w-4 text-success" />
              {english ? "Open to all roles & guests" : "متاح لجميع الأدوار والزوار بدون قيود صلاحيات"}
            </span>
          </div>
        </section>

        {/* Live Contrast & Status Tokens Preview */}
        <section className="space-y-4 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6">
          <div>
            <h2 className="text-base font-bold text-foreground">
              {english ? "Live UI & Status Contrast Preview" : "معاينة فورية لتباين الواجهة وحالات التوريد"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {english
                ? "Verify readability of buttons, inputs, tables, and operational alerts in your selected theme."
                : "تحقق من وضوح التباين للأزرار والحقول والجداول وحالات التنبيه في الستايل المختار."}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Controls & Status Badges */}
            <div className="space-y-4 rounded-xl border border-border bg-background p-4">
              <div className="flex flex-wrap gap-2">
                <Button size="sm">{english ? "Primary Action" : "إجراء رئيسي"}</Button>
                <Button size="sm" variant="secondary">
                  {english ? "Secondary" : "ثانوي"}
                </Button>
                <Button size="sm" variant="outline">
                  {english ? "Outline" : "محيطي"}
                </Button>
                <Button size="sm" variant="destructive">
                  {english ? "Destructive" : "حذف"}
                </Button>
              </div>

              <input
                type="text"
                readOnly
                value={english ? "Sample part code: BRG-6205-2RS" : "مثال لحقل إدخال: BRG-6205-2RS"}
                className="h-9 w-full rounded-lg border border-input bg-surface px-3 text-sm text-foreground"
              />

              <div className="flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-1 rounded-md border border-status-complete/30 bg-status-complete/12 px-2.5 py-1 text-xs font-semibold text-status-complete">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {english ? "Completed" : "مكتمل"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-status-partial/35 bg-status-partial/12 px-2.5 py-1 text-xs font-semibold text-status-partial">
                  {english ? "Partial Supply" : "توريد جزئي"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-status-over/35 bg-status-over/12 px-2.5 py-1 text-xs font-semibold text-status-over">
                  {english ? "Over-Supplied" : "توريد زائد"}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-status-expired/35 bg-status-expired/12 px-2.5 py-1 text-xs font-semibold text-status-expired">
                  {english ? "Out of Stock" : "منتهي"}
                </span>
              </div>
            </div>

            {/* Mini Table Preview */}
            <div className="overflow-hidden rounded-xl border border-border bg-background">
              <table className="w-full text-start text-xs">
                <thead className="border-b border-border bg-muted/60 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2.5 text-start font-semibold">
                      {english ? "Code" : "الرمز"}
                    </th>
                    <th className="px-3 py-2.5 text-start font-semibold">
                      {english ? "Item" : "الصنف"}
                    </th>
                    <th className="px-3 py-2.5 text-start font-semibold">
                      {english ? "Status" : "الحالة"}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border bg-surface">
                  <tr className="hover:bg-muted/30">
                    <td className="px-3 py-2.5 font-mono" dir="ltr">MAT-1042</td>
                    <td className="px-3 py-2.5 font-medium">{english ? "Bearing 6205" : "رمان بلي 6205"}</td>
                    <td className="px-3 py-2.5 font-semibold text-status-complete">
                      {english ? "Supplied" : "مكتمل"}
                    </td>
                  </tr>
                  <tr className="hover:bg-muted/30">
                    <td className="px-3 py-2.5 font-mono" dir="ltr">MAT-2098</td>
                    <td className="px-3 py-2.5 font-medium">{english ? "Hydraulic Seal" : "سيل هيدروليك"}</td>
                    <td className="px-3 py-2.5 font-semibold text-status-partial">
                      {english ? "Partial" : "جزئي"}
                    </td>
                  </tr>
                  <tr className="hover:bg-muted/30">
                    <td className="px-3 py-2.5 font-mono" dir="ltr">MAT-3310</td>
                    <td className="px-3 py-2.5 font-medium">{english ? "Drive Belt V-48" : "سير حركة V-48"}</td>
                    <td className="px-3 py-2.5 font-semibold text-status-expired">
                      {english ? "Expired" : "منتهي"}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Language Section */}
        <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
              <Globe className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-foreground">
                {english ? "Interface Language & Direction" : "لغة الواجهة واتجاه العرض"}
              </h2>
              <p className="text-xs text-muted-foreground">
                {english
                  ? "Switch seamlessly between Arabic (RTL) and English (LTR)."
                  : "بدّل بين العربية (من اليمين لليسار) والإنجليزية (من اليسار لليمين) فوراً."}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={!english ? "default" : "outline"}
              onClick={() => setLanguage(false)}
            >
              العربية (RTL)
            </Button>
            <Button
              size="sm"
              variant={english ? "default" : "outline"}
              onClick={() => setLanguage(true)}
            >
              English (LTR)
            </Button>
          </div>
        </section>
      </main>
    </div>
  );
}
