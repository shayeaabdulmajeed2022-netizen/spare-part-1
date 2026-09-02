import { Link } from "@tanstack/react-router";
import { Package, FileText, Moon, Sun, ChevronDown, Menu, AlertTriangle, History, Sparkles, TrendingDown, Activity, Bell, Users, LogOut, ScanSearch, Camera } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { NotificationBell } from "@/components/parts/NotificationBell";
import { OfflineIndicator } from "@/components/parts/OfflineIndicator";
import { useAuth } from "@/lib/auth-context";
import type { PermissionKey } from "@/lib/permissions";

const NAV: { to: string; label: string; icon: React.ComponentType<{ className?: string }>; permission: PermissionKey }[] = [
  { to: "/", label: "المواد", icon: Package, permission: "materials_view" },
  { to: "/visual-search", label: "البحث الذكي بالصورة", icon: ScanSearch, permission: "materials_view" },
  { to: "/indents", label: "الإندنتات", icon: FileText, permission: "indents_view" },
  { to: "/out-of-stock", label: "أصناف منتهية", icon: AlertTriangle, permission: "expired_items_view" },
  { to: "/stagnant", label: "الأصناف التي لم تُصرف", icon: TrendingDown, permission: "unissued_items_view" },
  { to: "/history", label: "HISTORY حركة الأصناف", icon: Activity, permission: "history_view" },
  { to: "/movements", label: "أرشيف الحركة", icon: History, permission: "movement_archive_view" },
  { to: "/notifications", label: "مركز الإشعارات", icon: Bell, permission: "notifications_view" },
  { to: "/auto-images", label: "اقتراح صور للأصناف", icon: Sparkles, permission: "image_suggestions_view" },
  { to: "/users", label: "إدارة المستخدمين", icon: Users, permission: "users_manage" },
];


export type HeaderAction = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
  danger?: boolean;
  highlight?: boolean;
  /** When set, the action is hidden unless the signed-in user holds this permission. */
  permission?: PermissionKey;
  fileInput?: { accept: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; disabled?: boolean };
};

export function AppHeader({ title, subtitle, accent = "primary", actions = [] }: {
  title: string;
  subtitle?: string;
  accent?: "primary" | "purple" | "orange" | "indigo";
  actions?: HeaderAction[];
}) {
  const { can, profile, signOut } = useAuth();
  const visibleNav = NAV.filter((n) => can(n.permission));
  const visibleActions = actions.filter((a) => !a.permission || can(a.permission));

  const [dark, setDark] = useState(false);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
  }, []);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("theme", next ? "dark" : "light"); } catch {}
  };

  const accentClass = {
    primary: "from-primary to-primary",
    purple: "from-purple-500 to-purple-600",
    orange: "from-orange-500 to-orange-600",
    indigo: "from-indigo-500 to-indigo-600",
  }[accent];

  return (
    <header className="bg-card shadow-md border-b border-border sticky top-0 z-30 backdrop-blur supports-[backdrop-filter]:bg-card/90">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className={`p-2 sm:p-3 rounded-xl shadow-lg bg-gradient-to-br ${accentClass}`}>
              <Package className="w-6 h-6 sm:w-7 sm:h-7 text-white" />
            </div>
            <div>
              <h1 className="text-lg sm:text-2xl font-bold text-foreground">{title}</h1>
              {subtitle && <p className="hidden sm:block text-xs text-muted-foreground mt-0.5">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <OfflineIndicator />
            {can("notifications_view") && <NotificationBell />}
            {can("materials_view") && (
              <Link
                to="/visual-search"
                aria-label="البحث المرئي"
                title="البحث المرئي"
                className="inline-flex items-center gap-2 min-h-[44px] px-3 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold shadow-lg hover:bg-indigo-700 active:scale-95 transition"
              >
                <Camera className="w-5 h-5" />
                <span className="hidden sm:inline">البحث المرئي</span>
              </Link>
            )}
            <div className="relative" ref={ref}>

              <button
                onClick={() => setOpen((v) => !v)}
                className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-primary text-primary-foreground hover:opacity-90 text-sm font-semibold shadow-lg"
                aria-label="القائمة"
              >
                <Menu className="w-4 h-4" />
                <span className="hidden sm:inline">القائمة</span>
                <ChevronDown className={`w-4 h-4 transition-transform ${open ? "rotate-180" : ""}`} />
              </button>
              {open && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
                  <div className="absolute left-0 mt-2 w-72 bg-card border border-border rounded-xl shadow-2xl overflow-hidden z-50">
                    <div className="px-4 py-2 text-[11px] font-bold text-muted-foreground bg-muted/50 uppercase tracking-wide">
                      التنقل
                    </div>
                    {visibleNav.map((n) => (
                      <Link
                        key={n.to}
                        to={n.to}
                        onClick={() => setOpen(false)}
                        className="flex items-center gap-3 px-4 py-3 text-sm font-semibold text-muted-foreground hover:text-foreground hover:bg-muted transition-colors border-b border-border last:border-0"
                        activeProps={{ className: "flex items-center gap-3 px-4 py-3 text-sm font-semibold bg-primary/10 text-primary border-b border-border" }}
                        activeOptions={{ exact: n.to === "/" }}
                      >
                        <n.icon className="w-4 h-4" />
                        {n.label}
                      </Link>
                    ))}

                    {visibleActions.length > 0 && (
                      <>
                        <div className="px-4 py-2 text-[11px] font-bold text-muted-foreground bg-muted/50 uppercase tracking-wide border-t border-border">
                          إجراءات الصفحة
                        </div>
                        {visibleActions.map((a, idx) => {
                          const colorClass = a.danger
                            ? "text-destructive"
                            : a.highlight
                              ? "text-indigo-600 dark:text-indigo-400"
                              : "text-foreground";
                          if (a.fileInput) {
                            return (
                              <label key={idx} className="flex items-center gap-3 px-4 py-3 hover:bg-muted cursor-pointer border-b border-border last:border-0">
                                <a.icon className={`w-4 h-4 ${colorClass}`} />
                                <span className={`font-semibold text-sm ${colorClass}`}>{a.label}</span>
                                <input
                                  type="file"
                                  accept={a.fileInput.accept}
                                  disabled={a.fileInput.disabled}
                                  onChange={(e) => { a.fileInput!.onChange(e); setOpen(false); }}
                                  className="hidden"
                                />
                              </label>
                            );
                          }
                          return (
                            <button
                              key={idx}
                              onClick={() => { a.onClick?.(); setOpen(false); }}
                              className="flex items-center gap-3 px-4 py-3 hover:bg-muted w-full text-right border-b border-border last:border-0"
                            >
                              <a.icon className={`w-4 h-4 ${colorClass}`} />
                              <span className={`font-semibold text-sm ${colorClass}`}>{a.label}</span>
                            </button>
                          );
                        })}
                      </>
                    )}

                    <div className="px-4 py-2 text-[11px] font-bold text-muted-foreground bg-muted/50 uppercase tracking-wide border-t border-border">
                      الحساب
                    </div>
                    <div className="px-4 py-2 text-xs text-muted-foreground">
                      {profile?.username ?? "..."}{profile?.is_super_admin ? " — Super Admin" : ""}
                    </div>
                    <button
                      onClick={() => { setOpen(false); void signOut(); }}
                      className="flex items-center gap-3 px-4 py-3 hover:bg-muted w-full text-right text-destructive"
                    >
                      <LogOut className="w-4 h-4" />
                      <span className="font-semibold text-sm">تسجيل الخروج</span>
                    </button>

                  </div>
                </>
              )}
            </div>

            <button
              onClick={toggle}
              aria-label="تبديل الوضع الليلي"
              className="p-2.5 bg-muted hover:bg-muted/70 rounded-xl transition-colors text-foreground"
            >
              {dark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
