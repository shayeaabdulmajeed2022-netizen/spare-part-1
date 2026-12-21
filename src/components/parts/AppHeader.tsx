import { Link, useRouterState } from "@tanstack/react-router";
import { Package, FileText, Moon, Sun, ChevronDown, Menu, AlertTriangle, History, Sparkles, TrendingDown, Activity, Bell, Users, HardDrive, LogOut, ScanSearch, Camera, X, Globe, MoreHorizontal, ShoppingBag } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { NotificationBell } from "@/components/parts/NotificationBell";
import { OfflineIndicator } from "@/components/parts/OfflineIndicator";
import { useAuth } from "@/lib/auth-context";
import type { PermissionKey } from "@/lib/permissions";

const NAV: { to: string; label: string; english: string; icon: React.ComponentType<{ className?: string }>; permission: PermissionKey }[] = [
  { to: "/", label: "المواد", english: "Materials", icon: Package, permission: "materials_view" },
  { to: "/visual-search", label: "البحث الذكي بالصورة", english: "Visual search", icon: ScanSearch, permission: "visual_search_view" },
  { to: "/indents", label: "الإندنتات", english: "Indents", icon: FileText, permission: "indents_view" },
  { to: "/local-orders", label: "الطلبات المحلية", english: "Local orders", icon: ShoppingBag, permission: "local_orders_view" },
  { to: "/out-of-stock", label: "أصناف منتهية", english: "Out of stock", icon: AlertTriangle, permission: "expired_items_view" },
  { to: "/stagnant", label: "الأصناف التي لم تُصرف", english: "Unissued items", icon: TrendingDown, permission: "unissued_items_view" },
  { to: "/history", label: "HISTORY حركة الأصناف", english: "Item history", icon: Activity, permission: "history_view" },
  { to: "/movements", label: "أرشيف الحركة", english: "Movement archive", icon: History, permission: "movement_archive_view" },
  { to: "/notifications", label: "مركز الإشعارات", english: "Notifications", icon: Bell, permission: "notifications_view" },
  { to: "/auto-images", label: "اقتراح صور للأصناف", english: "Image suggestions", icon: Sparkles, permission: "image_suggestions_view" },
  { to: "/users", label: "إدارة المستخدمين", english: "Users", icon: Users, permission: "users_manage" },
  { to: "/storage", label: "قسم التخزين", english: "Storage", icon: HardDrive, permission: "storage_manage" },
];

export type HeaderAction = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
  danger?: boolean;
  highlight?: boolean;
  permission?: PermissionKey;
  fileInput?: { accept: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; disabled?: boolean };
};

export function AppHeader({ title, subtitle, actions = [] }: {
  title: string;
  subtitle?: string;
  accent?: "primary" | "purple" | "orange" | "indigo";
  actions?: HeaderAction[];
}) {
  const { can, profile, signOut } = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const visibleNav = NAV.filter((n) => can(n.permission));
  const visibleActions = actions.filter((a) => !a.permission || can(a.permission));
  const translatedTitle = NAV.find((n) => n.to === pathname)?.english ?? title;
  const [dark, setDark] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [english, setEnglish] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDark(document.documentElement.classList.contains("dark"));
    setEnglish(document.documentElement.lang === "en");
  }, []);
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (actionsRef.current && !actionsRef.current.contains(e.target as Node)) setActionsOpen(false);
    };
    const onEscape = (e: KeyboardEvent) => { if (e.key === "Escape") { setActionsOpen(false); setDrawerOpen(false); } };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onEscape);
    return () => { document.removeEventListener("mousedown", onClick); document.removeEventListener("keydown", onEscape); };
  }, []);
  useEffect(() => { setDrawerOpen(false); setActionsOpen(false); }, [pathname]);
  useEffect(() => {
    document.body.style.overflow = drawerOpen ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [drawerOpen]);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try { localStorage.setItem("theme", next ? "dark" : "light"); } catch {}
  };
  const toggleLanguage = () => {
    const next = !english;
    setEnglish(next);
    document.documentElement.lang = next ? "en" : "ar";
    document.documentElement.dir = next ? "ltr" : "rtl";
    try { localStorage.setItem("app-language", next ? "en" : "ar"); } catch {}
  };

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-18 items-center justify-between gap-3 border-b border-sidebar-border px-5">
        <Link to="/" onClick={() => setDrawerOpen(false)} className="flex min-w-0 items-center gap-3 text-sidebar-accent-foreground">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground"><Package className="h-5 w-5" /></span>
          <span className="truncate text-base font-bold">{english ? "Spare Parts" : "إدارة قطع الغيار"}</span>
        </Link>
        <Button variant="ghost" size="icon" className="lg:hidden text-sidebar-foreground hover:bg-sidebar-accent" aria-label={english ? "Close navigation" : "إغلاق القائمة"} onClick={() => setDrawerOpen(false)}><X /></Button>
      </div>
      <nav aria-label={english ? "Main navigation" : "التنقل الرئيسي"} className="flex-1 overflow-y-auto p-3 space-y-0.5">
        <p className="px-3 pb-2 pt-3 text-[11px] font-semibold text-sidebar-foreground/60">{english ? "WORKSPACE" : "مساحة العمل"}</p>
        {visibleNav.map((n) => (
          <Link key={n.to} to={n.to} activeOptions={{ exact: n.to === "/" }} onClick={() => setDrawerOpen(false)} className="app-nav-link flex min-h-10 items-center gap-3 px-3 py-2 text-sm font-medium text-sidebar-foreground" activeProps={{ 'data-status': 'active' }}>
            <n.icon className="h-4 w-4 shrink-0" /><span className="min-w-0 truncate">{english ? n.english : n.label}</span>
          </Link>
        ))}
      </nav>
      <div className="border-t border-sidebar-border p-3">
        <div className="flex min-w-0 items-center gap-3 rounded-md bg-sidebar-accent px-3 py-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-sidebar-primary text-sidebar-primary-foreground font-bold">{profile?.username?.slice(0, 1)?.toUpperCase() || "U"}</span>
          <div className="min-w-0 flex-1"><p className="truncate text-sm font-semibold text-sidebar-accent-foreground">{profile?.username || "..."}</p><p className="truncate text-xs text-sidebar-foreground/70">{profile?.is_super_admin ? "Super Admin" : english ? "Team member" : "عضو الفريق"}</p></div>
          <Button variant="ghost" size="icon" onClick={() => void signOut()} title={english ? "Sign out" : "تسجيل الخروج"} aria-label={english ? "Sign out" : "تسجيل الخروج"} className="shrink-0 text-sidebar-foreground hover:bg-sidebar-accent"><LogOut /></Button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="app-sidebar fixed inset-y-0 start-0 z-40 hidden w-64 lg:block" aria-label={english ? "Sidebar" : "الشريط الجانبي"}>{sidebar}</aside>
      {drawerOpen && <>
        <div className="fixed inset-0 z-40 bg-foreground/40 lg:hidden" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
        <aside className="app-sidebar fixed inset-y-0 start-0 z-50 w-[min(18rem,85vw)] shadow-2xl lg:hidden" aria-label={english ? "Sidebar" : "الشريط الجانبي"}>{sidebar}</aside>
      </>}
      <header className="app-header" dir={english ? "ltr" : "rtl"}>
        <div className="mx-auto grid min-h-18 max-w-[1600px] grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-4 py-2 sm:flex sm:justify-between sm:gap-3 sm:px-6 lg:px-8">
          <div className="contents sm:flex sm:min-w-0 sm:items-center sm:gap-3">
            <Button variant="ghost" size="icon" className="shrink-0 lg:hidden" onClick={() => setDrawerOpen(true)} aria-label={english ? "Open navigation" : "فتح القائمة"}><Menu /></Button>
            <div className="col-span-2 row-start-2 min-w-0 pb-1 sm:col-auto sm:row-auto sm:py-2"><h1 className="truncate text-lg font-bold text-foreground sm:text-xl">{english ? translatedTitle : title}</h1>{subtitle && <p className="hidden truncate text-xs text-muted-foreground sm:block">{english ? "Spare parts management" : subtitle}</p>}</div>
          </div>
          <div className="col-start-2 row-start-1 flex shrink-0 items-center gap-1 sm:col-auto sm:row-auto sm:gap-2">
            <OfflineIndicator />
            {can("notifications_view") && <NotificationBell />}
            {can("visual_search_view") && <Link to="/visual-search" aria-label={english ? "Visual search" : "البحث المرئي"} title={english ? "Visual search" : "البحث المرئي"} className="inline-flex h-9 w-9 items-center justify-center rounded-md text-primary hover:bg-accent"><Camera className="h-5 w-5" /></Link>}
            {visibleActions.length > 0 && <div className="relative" ref={actionsRef}>
              <Button variant="outline" size="sm" className="gap-1 px-2 sm:px-3" onClick={() => setActionsOpen((v) => !v)} aria-expanded={actionsOpen} aria-label={english ? "Page actions" : "إجراءات الصفحة"}>
                <MoreHorizontal className="h-4 w-4" /><span className="hidden sm:inline">{english ? "Actions" : "إجراءات"}</span><ChevronDown className="h-3 w-3" />
              </Button>
              {actionsOpen && <div className="absolute end-0 top-full z-50 mt-2 w-64 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border border-border bg-popover p-1 shadow-xl">
                {visibleActions.map((a, idx) => {
                  const actionClass = `flex min-h-10 w-full items-center gap-3 rounded px-3 py-2 text-start text-sm font-medium hover:bg-accent ${a.danger ? "text-destructive" : a.highlight ? "text-primary" : "text-popover-foreground"}`;
                  return a.fileInput ? <label key={idx} className={actionClass + (a.fileInput.disabled ? " opacity-50" : " cursor-pointer")}><a.icon className="h-4 w-4 shrink-0" /><span>{a.label}</span><input type="file" accept={a.fileInput.accept} disabled={a.fileInput.disabled} onChange={(e) => { a.fileInput?.onChange(e); setActionsOpen(false); }} className="hidden" /></label>
                    : <Button key={idx} variant="ghost" className={actionClass} onClick={() => { a.onClick?.(); setActionsOpen(false); }}><a.icon className="h-4 w-4 shrink-0" /><span>{a.label}</span></Button>;
                })}
              </div>}
            </div>}
            <Button variant="ghost" size="icon" className="shrink-0" onClick={toggleLanguage} aria-label={english ? "Switch to Arabic" : "Switch to English"} title={english ? "العربية" : "English"}><Globe /></Button>
            <Button variant="ghost" size="icon" className="shrink-0" onClick={toggleTheme} aria-label={english ? "Toggle color theme" : "تبديل الوضع الليلي"} title={english ? "Toggle color theme" : "تبديل الوضع الليلي"}>{dark ? <Sun /> : <Moon />}</Button>
          </div>
        </div>
      </header>
    </>
  );
}
